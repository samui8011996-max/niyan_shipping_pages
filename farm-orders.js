// ===================================================================
// HIHI 農場訂單(2026-12-16)
// 農場購買頁 hihifarmhoulong.com/shop.html 的訂單,存在 D1 farm_orders,由 functions/farm.js 收單。
// 有客人姓名電話地址,所以跟遊戲名單用同一把密碼(LEADS_KEY),這台瀏覽器輸入過一次就記住。
// 不輪詢(省 D1 額度):打開出貨幫手時查一次、切到這個分頁查一次,其他時候按「重新整理」。
// ===================================================================
const FARM_STATUSES = ["待付款", "待對帳", "待出貨", "待取貨", "待退款", "已出貨", "已取貨", "已取消"];
const FARM_DONE = ["已出貨", "已取貨", "已取消"];
// 現在的狀態 → 下一步按鈕
const FARM_NEXT = { "待付款": ["待出貨", "已收到款"], "待對帳": ["待出貨", "對帳完成"], "待出貨": ["已出貨", "標記已出貨"], "待取貨": ["已取貨", "標記已取貨"], "待退款": ["已取消", "已退款給客人"] };
const FARM_TRACK_URL = no => `https://www.t-cat.com.tw/Inquire/TraceDetail.aspx?BillID=${encodeURIComponent(no)}&ReturnUrl=Trace.aspx`;
let farmOrders = [];
let farmFilter = "待處理";

async function farmCall(body) {
  const res = await fetch("/farm", {
    method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ key: leadsGetKey(), ...body }),
  });
  const data = await res.json();
  if (!data.ok) {
    if (data.badKey) leadsSetKey("");
    throw Object.assign(new Error(data.error || "未知錯誤"), { status: data.status });
  }
  return data;
}

async function loadFarmOrders(quiet) {
  let key = leadsGetKey();
  if (!key) {
    if (quiet) return;
    key = (prompt("農場訂單密碼(跟遊戲名單同一組):") || "").trim();
    if (!key) return;
  }
  if (!quiet) setStatus("farmStatus", "loading", "讀取中…");
  try {
    const data = await farmCall({ action: "list", key, all: !quiet });
    leadsSetKey(key);
    farmOrders = data.orders;
    renderFarmOrders();
    if (!quiet) setStatus("farmStatus", "success", `✓ ${farmOpen().length} 張待處理`);
  } catch (e) {
    if (quiet) console.warn("農場訂單:", e.message);
    else setStatus("farmStatus", "error", "✗ " + e.message);
  }
}

const farmOpen = () => farmOrders.filter(o => !FARM_DONE.includes(o.status));
const farmItems = o => o.items.map(i => `${i.short} x${i.qty}`).join("、");
const farmMoney = n => "$" + Number(n).toLocaleString("en-US");

function renderFarmOrders() {
  const open = farmOpen();
  const badge = document.getElementById("farmCount");
  badge.textContent = open.length;
  badge.hidden = !open.length;

  const groups = [["待處理", open], ...["待付款", "待對帳", "待出貨", "待取貨", "待退款"].map(s => [s, farmOrders.filter(o => o.status === s)]),
    ["已完成", farmOrders.filter(o => FARM_DONE.includes(o.status))]];
  document.getElementById("farmFilter").innerHTML = groups.map(([n, l]) =>
    `<button type="button" class="fmt-pill${n === farmFilter ? " active" : ""}"${n === "待處理" ? "" : ` data-s="${n}"`} onclick="farmFilter='${n}';renderFarmOrders()">${n} ${l.length}</button>`).join("");

  const rows = (groups.find(g => g[0] === farmFilter) || groups[0])[1];
  document.getElementById("farmList").innerHTML = rows.map(o => {
    let next = FARM_NEXT[o.status];
    if (next && next[0] === "待出貨" && o.ship === "pickup") next = ["待取貨", next[1]];   // 現場取貨的收到款後是等客人來拿
    return `
    <div class="farm-order" data-s="${escapeHtml(o.status)}">
      <div class="farm-top">
        <span class="farm-state">${escapeHtml(o.status)}</span><b>${escapeHtml(o.no)}</b>
        <span>${escapeHtml(o.time.slice(5, 16).replace("-", "/"))}</span><span class="farm-ship">${escapeHtml(o.shipName)}</span><span>${escapeHtml(o.payName)}</span>
        <span class="farm-total">${farmMoney(o.total)}</span>
      </div>
      <div class="farm-items">${escapeHtml(farmItems(o))}</div>
      <div class="farm-who">${escapeHtml(o.name)}　${escapeHtml(o.phone)}　${escapeHtml(o.email)}${o.addr ? "<br>" + escapeHtml(o.addr) : ""}${o.note ? "<br>備註：" + escapeHtml(o.note) : ""}</div>
      ${o.last5 ? `<div class="farm-last5">匯款後五碼 <b>${escapeHtml(o.last5)}</b></div>` : ""}
      ${o.ship === "home" && o.status !== "已取消" ? `<form class="farm-track" onsubmit="saveFarmTrack(event,${o.id})">
        <label for="track${o.id}">黑貓單號</label><input id="track${o.id}" inputmode="numeric" autocomplete="off" placeholder="貼上託運單號" value="${escapeHtml(o.track)}">
        <button class="btn btn-secondary">${o.track ? "更新" : "儲存"}</button>
        ${o.track ? `<a href="${FARM_TRACK_URL(o.track)}" target="_blank" rel="noopener noreferrer">查配送進度 ↗</a>` : ""}</form>` : ""}
      <div class="farm-act">
        ${next ? `<button class="btn btn-primary" onclick="setFarmStatus(${o.id},'${next[0]}')">${next[1]}</button>` : ""}
        <button class="btn btn-secondary" onclick="copyFarmOrder(${o.id})">複製出貨資料</button>
        ${FARM_DONE.includes(o.status) ? `<button class="btn btn-secondary" onclick="deleteFarmOrder(${o.id})">刪除</button>` : ""}
        <select aria-label="改狀態" onchange="setFarmStatus(${o.id},this.value)">${FARM_STATUSES.map(s => `<option${s === o.status ? " selected" : ""}>${s}</option>`).join("")}</select>
      </div>
    </div>`;
  }).join("") || `<div class="attn-empty">沒有訂單</div>`;
}

async function setFarmStatus(id, status) {
  const o = farmOrders.find(x => x.id === id);
  if (status === "已出貨" && !await putFarmTrack(id)) return;   // 單號填了沒按儲存就按出貨 → 先幫忙存
  try {
    const r = await farmCall({ action: "status", id, status, from: o.status });
    setStatus("farmStatus", "success", `✓ ${o.no} 改成「${status}」${r.mailed ? "，已寄信通知客人" : ""}`);
    o.status = status;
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
    o.track = (await farmCall({ action: "track", id, track: el.value })).track;
    setStatus("farmStatus", "success", o.track ? `✓ ${o.no} 單號 ${o.track} 已儲存,客人查訂單看得到` : `✓ ${o.no} 單號已清除`);
    return true;
  } catch (x) { setStatus("farmStatus", "error", `✗ ${o.no}:${x.message}`); return false; }
}

async function deleteFarmOrder(id) {
  const o = farmOrders.find(x => x.id === id);
  if (!confirm(`刪除 ${o.no}(${o.name})?客人資料會一起刪掉,不能復原。`)) return;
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
  const rows = [["訂單編號", "時間", "狀態", "取貨方式", "付款方式", "姓名", "電話", "信箱", "地址", "品項", "總額", "後五碼", "託運單號", "備註"]]
    .concat(farmOrders.map(o => [o.no, o.time, o.status, o.shipName, o.payName, o.name, "\t" + o.phone, o.email, o.addr, farmItems(o), o.total, o.last5 && "\t" + o.last5, o.track && "\t" + o.track, o.note]));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + rows.map(r => r.map(esc).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
  a.download = `HIHI農場訂單_${todayStr()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function maybeLoadFarmOnTabSwitch(panel) {
  if (panel === "farm" && leadsGetKey()) loadFarmOrders();
}
