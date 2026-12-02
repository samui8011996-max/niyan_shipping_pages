// ===================================================================
// 星座貓X蛋糕(起士公爵聯名,2026-10-30 上架)
// 廠商直接出貨(跟黑熊一樣不進我們的黑貓出貨表),但不寫試算表(使用者 2026-10-30):
//   1. 按「上傳包貨平台與試算表」時,訂單編號 + 品項 + 數量存進 D1 的 cake_orders(不存個資)
//   2. 點統計字卡「星座貓X蛋糕」→ 小視窗讀 D1 列出來
//   3. 廠商對照區多一張卡:「複製成試算表格式」貼進起士試算表(先對重複)
//      —— 個資只從這次載入的訂單表拿,不經過伺服器
//
// 品項寫法:星座貓X蛋糕 規格:天蠍-敢愛敢恨
//   星座看規格(「敢愛敢恨|天蠍座(10/24-11/22)」「天蠍座開運胖胖貓」),規格沒有才看品名(「天蠍生日開運禮」)
//   蛋糕款式:閃耀無比 / 敢愛敢恨 / 情感滿溢 / 經典LOGO(經典LOGO 不分星座)
// ===================================================================
const CAKE_CATEGORY = "星座貓X蛋糕";
const CAKE_STYLES = ["閃耀無比", "敢愛敢恨", "情感滿溢", "經典LOGO"];
// 廠商(起士公爵)統計數量用的試算表,小視窗裡放一顆捷徑(使用者 2026-10-30)
const CAKE_SHEET_URL = "https://docs.google.com/spreadsheets/d/1omoym5muBdAYd4gBmAvwt5vtUoOoaV_ZPXk7HdJvsjk/edit?gid=41937453#gid=41937453";

function openCakeSheet() { window.open(CAKE_SHEET_URL, "_blank"); }

function isCakeRow(r) {
  return (r["_類別列表"] || []).includes(CAKE_CATEGORY);
}

// 星座只取前兩個字(天蠍座 → 天蠍),品名「天蠍生日開運禮」也是兩個字,才對得到
function cakeZodiac(text) {
  const s = String(text ?? "");
  let best = "", bestPos = Infinity;
  ZODIAC_SIGNS.forEach(z => {
    const pos = s.indexOf(z.slice(0, 2));
    if (pos !== -1 && pos < bestPos) { bestPos = pos; best = z.slice(0, 2); }
  });
  return best;
}

function cakeStyle(spec) {
  const known = CAKE_STYLES.find(x => spec.toUpperCase().includes(x.toUpperCase()));
  if (known) return known;
  // 新款式:抓「XXXX|天蠍座」的 XXXX
  const m = spec.match(/([^\s:：,，|｜]+)\s*[|｜]\s*\S{2}座/);
  return m ? m[1] : "";
}

function cakeItemLabel(r) {
  const spec = [r["規格設定"] ?? "", r["客製刻印選項"] ?? ""].map(String).join(" ");
  const zodiac = cakeZodiac(spec) || cakeZodiac(r["商品名稱"]);
  const style = cakeStyle(spec);
  const detail = [zodiac, style].filter(Boolean).join("-");
  return CAKE_CATEGORY + (detail ? " 規格:" + detail : (spec.trim() ? " 規格:" + spec.trim() : ""));
}

const cakeQty = r => parseInt(r["數量"], 10) || 1;

function buildCakeRows(rows, date) {
  return rows.filter(isCakeRow).map(r => ({
    key: String(r["商品訂單編號"] || "").trim() || (String(r["訂單編號"] || "") + "|" + cakeItemLabel(r)),
    orderId: String(r["訂單編號"] || "").trim(),
    item: cakeItemLabel(r),
    qty: cakeQty(r),
    date,
  }));
}

// 回傳一行給狀態列用的摘要(失敗不擋後面的試算表/字卡上傳)
async function uploadCakeOrders(cakeRows) {
  if (!cakeRows.length) return "";
  try {
    const res = await fetch(getGsUrl(), {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "addCakeOrders", rows: cakeRows }),
    });
    const data = await res.json();
    console.log("[星座貓X蛋糕上傳回應]", data);
    return data.ok ? `${CAKE_CATEGORY} ${data.count}` : `${CAKE_CATEGORY}上傳失敗(${data.error || "未知錯誤"})`;
  } catch (e) {
    return `${CAKE_CATEGORY}上傳失敗(${e.message})`;
  }
}

// ---- 起士公爵出貨試算表的貼上格式(使用者 2026-11-11)----
// 對方的試算表我們沒辦法直接寫,改成「一筆一列、欄位用 Tab 隔開」,在對方試算表點 A 欄第一個空白列 Ctrl+V 就會自動分到各欄。
// 欄位順序照對方表頭(41 欄),起士填寫的欄位(小精靈單號/宅配單號/到貨日)跟用不到的欄位都留空。
// 個資只從這次載入的訂單表拿,只放剪貼簿,不經伺服器、不存 D1。
const CAKE_SHEET_HEADERS = [
  "拋單日期", "小精靈單號(起士填寫)", "宅配單號(起士填寫)", "到貨日(起士填寫)", "總金額(單品免運)", "星座",
  "訂單編號", "商品訂單編號", "訂單狀態", "商品名稱", "規格設定", "客製刻印選項", "商品編號", "賣家商品代碼",
  "規格管理代碼", "品牌編號", "品牌名稱", "數量", "價格", "每個商品的折扣", "成本", "商品總金額",
  "訂單優惠券折抵金額", "合計運費", "訂單下單日期", "完成付款日", "地址填寫日", "訂單確認日期", "出貨日期",
  "寄送完成日期", "配送方式", "貨運業者", "物流單編號", "合併運送群組編號", "運費類型", "寄件人", "寄件人電話",
  "收件人姓名", "收件人聯絡電話", "配送地址", "備註",
];
const CAKE_UNIT_PRICE = 660;   // 單品免運價,對方表「總金額」欄 = 660 x 數量

// 欄位裡如果有 Tab / 換行會把格子拆歪,換成空白
const cakeCell = v => String(v ?? "").replace(/[\t\r\n]+/g, " ").trim();

// opts.skipIds:已經在起士試算表上的訂單編號(Set),這些整張單都不放進來
// 回傳 { tsv, rows:放進來的, dup:被挑掉的(已在表上), multi:同一張單有好幾個蛋糕的訂單編號 }
function buildCakeSheet(rows, opts = {}) {
  const now = opts.now || new Date();
  const skip = opts.skipIds || new Set();
  const date = `${now.getMonth() + 1}/${now.getDate()}`;
  const seen = new Set();   // 同一份訂單表裡重複出現的同一個商品(商品訂單編號一樣)只算一次
  const keep = [], dup = [];
  rows.filter(isCakeRow).forEach(r => {
    const id = String(r["訂單編號"] ?? "").trim();
    const key = String(r["商品訂單編號"] ?? "").trim() || (id + "|" + cakeItemLabel(r) + "|" + cakeQty(r));
    if (seen.has(key)) return;
    seen.add(key);
    (skip.has(id) ? dup : keep).push(r);
  });
  const perId = new Map();
  keep.forEach(r => { const id = String(r["訂單編號"] ?? "").trim(); perId.set(id, (perId.get(id) || 0) + 1); });
  const multi = [...perId].filter(([, n]) => n > 1).map(([id]) => id);

  const tsv = keep.map(r => {
    const label = cakeItemLabel(r);
    const detail = label.replace(CAKE_CATEGORY, "").replace(/^\s*規格:/, "").trim();   // 天蠍-閃耀無比
    const qty = cakeQty(r);
    const v = {
      "拋單日期": date,
      "總金額(單品免運)": CAKE_UNIT_PRICE * qty,
      "星座": /經典LOGO/i.test(detail) ? "經典LOGO" : detail,
      "訂單編號": r["訂單編號"],
      "數量": qty,
      "寄件人": SENDER_NAME,
      "寄件人電話": OFFSHORE_SENDER.phone,
      "收件人姓名": r["收件人姓名"],
      "收件人聯絡電話": r["收件人聯絡電話"],
      "配送地址": r["配送地址"],
      "備註": `${detail || label} x${qty}`,
    };
    return CAKE_SHEET_HEADERS.map(h => cakeCell(v[h])).join("\t");
  }).join("\n");
  return { tsv, rows: keep, dup, multi };
}

// ---- 讀起士試算表(2026-12-02 改寫)----
// 起士試算表一個月一張分頁,名稱是民國年.月(「115.11」「115.12」),新的月份放最前面,還有一張「庫存(請勿編輯)」。
// 以前只讀 gid=0(=11 月分頁),12 月分頁開了以後 12 月貼過的單對不到 → 重複貼(使用者 2026-12-02)。
// 使用者:以後還會有其他月份,不要再有類似的錯 → 現在的讀法:
//   1. 從第一個月(115.11)一路讀到下個月,每個月都用分頁名稱讀(1~9 月「116.1」「116.01」兩種寫法都試)
//   2. 另外再讀第一張分頁(不指定名稱),就算最新那張名稱打錯也讀得到
//   3. gviz 找不到分頁名稱時不會報錯,會默默回第一張分頁 → 用「內容跟第一張一樣、拋單日期也不是那個月」判斷成找不到,
//      過去的月份找不到就在畫面上警告(那個月的單沒檢查到),不假裝沒問題
// 只讀 A 拋單日期、C 宅配單號、G 訂單編號,不讀個資;瀏覽器直接讀(試算表是公開檢視),不經伺服器
const CAKE_SHEET_GVIZ = "https://docs.google.com/spreadsheets/d/1omoym5muBdAYd4gBmAvwt5vtUoOoaV_ZPXk7HdJvsjk/gviz/tq?tqx=out:csv";
const CAKE_SHEET_FIRST_MONTH = [2026, 11];   // 起士試算表第一個月份分頁(115.11)

// 回傳 [{ y, m, label:"115.12", names:["115.12"] }, …],從第一個月到 now 的下個月
function cakeSheetMonths(now = new Date()) {
  const out = [];
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  for (let d = new Date(CAKE_SHEET_FIRST_MONTH[0], CAKE_SHEET_FIRST_MONTH[1] - 1, 1); d <= end; d.setMonth(d.getMonth() + 1)) {
    const y = d.getFullYear(), m = d.getMonth() + 1, roc = y - 1911;
    const names = [`${roc}.${m}`];
    if (m < 10) names.push(`${roc}.0${m}`);
    out.push({ y, m, label: `${roc}.${m}`, names });
  }
  return out;
}

// 簡單的 CSV 解析(格子裡可能有換行,例如 A 欄表頭)
function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell.trim()); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell.trim()); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows.filter(r => r.some(Boolean));
}

async function fetchCakeTab(name) {
  const url = CAKE_SHEET_GVIZ + (name ? "&sheet=" + encodeURIComponent(name) : "") +
    "&tq=" + encodeURIComponent("select G, C, A") + "&_=" + Date.now();
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`${name || "第一張"}分頁 HTTP ${res.status}`);
  return await res.text();
}

// 讀全部月份分頁。回傳 { rows:[[訂單編號, 宅配單號], …], missing:["115.10", …](過去月份找不到的分頁) }
// 表頭不對(G 欄不是訂單編號、C 欄不是宅配單號)直接丟錯:寧可說檢查不了,也不要假裝沒有重複
async function fetchCakeSheetAll(now = new Date()) {
  const months = cakeSheetMonths(now);
  const names = [null, ...months.flatMap(x => x.names)];
  const texts = await Promise.all(names.map(fetchCakeTab));
  const byName = new Map(names.map((n, i) => [n, texts[i]]));
  const firstText = byName.get(null);

  const rows = [];
  const useText = (text, label) => {
    const aoa = parseCsv(text);
    const h = aoa[0] || [];
    if (h[0] !== "訂單編號" || !String(h[1] || "").includes("宅配單號")) {
      throw new Error(`起士試算表「${label}」分頁的欄位變了(G 欄應該是訂單編號、C 欄是宅配單號)`);
    }
    aoa.slice(1).forEach(r => rows.push([r[0] || "", r[1] || ""]));
    return aoa.slice(1);
  };
  useText(firstText, "第一張");

  const missing = [];
  const curKey = now.getFullYear() * 12 + now.getMonth() + 1;
  months.forEach(mo => {
    const found = mo.names.some(n => {
      const text = byName.get(n);
      if (text !== firstText) { useText(text, n); return true; }
      // 內容跟第一張一樣:可能它就是第一張,也可能是找不到被換成第一張 → 看拋單日期是不是這個月
      return parseCsv(text).slice(1).some(r => String(r[2] || "").startsWith(mo.m + "/"));
    });
    if (!found && mo.y * 12 + mo.m < curKey) missing.push(mo.label);
  });
  return { rows, missing };
}

// 已經在起士試算表上的訂單編號(全部月份)
async function fetchCakeSheetIds() {
  const { rows, missing } = await fetchCakeSheetAll();
  const ids = new Set(rows.map(r => r[0]).filter(Boolean));
  ids.missing = missing;
  return ids;
}

// 兩道重複檢查(起士試算表 + D1)同時跑。載入訂單時卡片先過濾一次、按複製時再檢查一次都用這個
async function cakeRunChecks() {
  const orderIds = [...new Set((loadedRows || []).filter(isCakeRow).map(x => String(x["訂單編號"] ?? "").trim()).filter(Boolean))];
  const [sheetRes, d1Res] = await Promise.allSettled([fetchCakeSheetIds(), fetchCakeCopied(orderIds)]);
  const errs = [];
  if (sheetRes.status === "rejected") errs.push(`讀不到起士試算表(${sheetRes.reason.message})`);
  if (d1Res.status === "rejected") errs.push(`D1 查不到複製記錄(${d1Res.reason.message})`);
  return { sheetRes, d1Res, errs };
}

function cakeFilter(sheetRes, d1Res) {
  const sheetIds = sheetRes.status === "fulfilled" ? sheetRes.value : new Set();
  const copied = d1Res.status === "fulfilled" ? d1Res.value : new Map();
  const skip = new Set([...sheetIds, ...copied.keys()].filter(id => !cakeForceIds.has(id)));
  return { sheetIds, copied, r: buildCakeSheet(loadedRows || [], { skipIds: skip }) };
}

// 卡片上的「今天 N 筆」:載入訂單後先過濾掉已經貼過的,只算新的(使用者 2026-12-02:一開始就要先過濾)
let cakeCountToken = 0;
async function refreshCakeBlockCount() {
  const el = document.getElementById("cakeBlockBody");
  if (!el) return;
  const token = ++cakeCountToken;
  el.textContent = "檢查重複中…";
  const { sheetRes, d1Res, errs } = await cakeRunChecks();
  if (token !== cakeCountToken || !document.body.contains(el)) return;   // 中間又載入了別的訂單表
  if (errs.length) {
    errs.forEach(e => console.warn("[星座貓X蛋糕] 卡片重複檢查失敗:", e));
    el.textContent = "重複檢查失敗,還不知道有幾筆新單,按右邊「複製成試算表格式」會再檢查一次";
    return;
  }
  const n = cakeFilter(sheetRes, d1Res).r.rows.length;
  el.innerHTML = n
    ? `今天 <span style="font-size:18px;font-weight:800;color:#D81B60">${n}</span> 筆新蛋糕單,按右邊「複製成試算表格式」貼到起士試算表`
    : "今天沒有新的蛋糕單要貼";
}

// 「複製成試算表格式」:兩道重複檢查都過了才複製(使用者 2026-12-02:絕對不能重複出單)
//   第一道:讀起士試算表全部月份分頁的訂單編號(fetchCakeSheetIds)
//   第二道:問 D1 哪些訂單已經按過複製(checkCakeCopied;複製成功時 markCakeCopied 記時間)
//   任何一張單在其中一邊有記錄,整張單都不複製。檢查失敗就不複製,要硬複製得自己再按、再確認一次。
//   「D1 記過、起士表上卻找不到」可能是複製了還沒貼、或被刪掉 → 也擋,列出來讓人確認後才能重新複製
let cakeForceIds = new Set();   // 使用者確認「這幾張真的沒貼上」要重新複製的訂單編號(複製成功就清掉)

async function cakeApi(payload) {
  const res = await fetch(getGsUrl(), {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || "未知錯誤");
  return data;
}

// 回傳 Map<訂單編號, 第一次複製時間>
async function fetchCakeCopied(orderIds) {
  const data = await cakeApi({ action: "checkCakeCopied", orderIds });
  return new Map((data.copied || []).map(x => [String(x.orderId), x.copiedAt || ""]));
}

async function copyCakeSheet(btn, force = false) {
  const note = document.getElementById("cakeSheetNote");
  const orig = btn.dataset.label || (btn.dataset.label = btn.textContent);
  const show = msgs => { if (note) { note.innerHTML = msgs.join(""); note.hidden = false; } };
  const idOf = x => String(x["訂單編號"] ?? "").trim();
  btn.disabled = true;
  btn.textContent = "檢查重複中…";
  try {
    const { sheetRes, d1Res, errs } = await cakeRunChecks();
    errs.forEach(e => console.warn("[星座貓X蛋糕] 重複檢查失敗:", e));
    if (errs.length && !force) {
      show([`<div class="cake-note-warn">⚠ 重複檢查沒做完,<b>這次沒有複製</b>:${errs.map(escapeHtml).join(";")}。等一下再按一次。</div>`,
        `<div class="cake-note-row"><button type="button" class="cake-note-btn" onclick="cakeForceCopy()">真的很急:不完整檢查也要複製</button></div>`]);
      return;
    }

    const { sheetIds, copied, r } = cakeFilter(sheetRes, d1Res);

    const msgs = [];
    if (errs.length) msgs.push(`<div class="cake-note-warn">⚠ 這次<b>只做了部分檢查</b>(${errs.map(escapeHtml).join(";")}),貼之前請自己對一下訂單編號</div>`);
    if (sheetIds.missing && sheetIds.missing.length) {
      msgs.push(`<div class="cake-note-warn">⚠ 起士試算表找不到這些月份的分頁:<b>${sheetIds.missing.map(escapeHtml).join("、")}</b>(分頁名稱要寫成「民國年.月」,例如 115.12),那幾個月只靠 D1 記錄檢查</div>`);
    }
    const listIds = ids => ids.map(id => {
      const items = r.dup.filter(x => idOf(x) === id).map(x => `${cakeItemLabel(x).replace(CAKE_CATEGORY + " 規格:", "")} x${cakeQty(x)}`);
      const when = copied.get(id) ? `(${escapeHtml(copied.get(id).slice(5, 16))} 複製過)` : "";
      return `<div class="cake-note-row">${escapeHtml(id)} ${escapeHtml(r.dup.find(x => idOf(x) === id)["收件人姓名"] || "")} — ${escapeHtml(items.join("、"))} ${when}</div>`;
    }).join("");
    const dupIds = [...new Set(r.dup.map(idOf))];
    const onSheet = dupIds.filter(id => sheetIds.has(id));
    const d1Only = dupIds.filter(id => !sheetIds.has(id));
    // 擋掉的只留一行(點開才看明細),主要顯示這次複製的新訂單(使用者 2026-12-02)
    if (onSheet.length) msgs.push(`<details class="cake-note-skip"><summary>另有 ${onSheet.length} 張單已經在起士試算表上,已略過</summary>${listIds(onSheet)}</details>`);
    if (d1Only.length) {
      msgs.push(`<div class="cake-note-warn">⚠ 我們的記錄(D1)顯示已經複製過、但起士試算表上找不到(${d1Only.length} 張單),<b>這次沒有複製</b>。可能是複製了還沒貼,或被刪掉了,請先到起士試算表確認:</div>` + listIds(d1Only) +
        `<div class="cake-note-row"><button type="button" class="cake-note-btn" onclick='cakeRecopy(${escapeHtml(JSON.stringify(d1Only))})'>確認起士表上真的沒有,重新複製這幾張</button></div>`);
    }
    if (r.multi.length) msgs.push(`<div class="cake-note-warn">同一張單有好幾個蛋糕,訂單編號會出現在好幾列:${r.multi.map(escapeHtml).join("、")}</div>`);

    if (!r.rows.length) {
      msgs.unshift(`<div class="cake-note-ok">沒有新的蛋糕單要貼</div>`);
      show(msgs);
      return;
    }
    try {
      await navigator.clipboard.writeText(r.tsv);
    } catch (e) {
      msgs.unshift(`<div class="cake-note-warn">複製失敗(${escapeHtml(e.message)}),再按一次試試</div>`);
      show(msgs);
      return;
    }
    cakeForceIds.clear();
    btn.textContent = "✓ 已複製";
    // 這次複製的新訂單:訂單編號、姓名、地址(個資只在這個瀏覽器顯示,不送出去;使用者 2026-12-02)
    // 樣式直接寫在元素上:index.html 被瀏覽器快取時新 CSS 套不到,會擠成一行(2026-12-02)
    const cell = (v, w) => `<span style="display:inline-block;min-width:${w};margin-right:16px;vertical-align:top">${escapeHtml(v)}</span>`;
    const newList = `<div style="margin:6px 0 2px 1em;font-size:13px;line-height:1.8">` + r.rows.map((x, i) =>
      `<div style="display:block;${i ? "border-top:1px dotted #ddd;" : ""}">` +
      cell(idOf(x), "13em") + cell(x["收件人姓名"] || "", "5em") + `<span>${escapeHtml(x["配送地址"] || "")}</span></div>`).join("") + `</div>`;
    msgs.unshift(`<div class="cake-note-ok">✓ 今日新訂單 <span style="font-size:20px;font-weight:800;color:#D81B60;padding:0 2px">${r.rows.length}</span> 筆,已複製,到起士試算表點 A 欄第一個空白格貼上</div>` + newList);
    // 記到 D1:下次再按就會被第二道檢查擋下來
    try {
      await cakeApi({ action: "markCakeCopied", rows: buildCakeRows(r.rows, todayStr("/")) });
      refreshCakeBlockCount();   // 卡片上的新單數跟著更新
    } catch (e) {
      console.warn("[星座貓X蛋糕] D1 記錄複製失敗", e);
      msgs.push(`<div class="cake-note-warn">⚠ D1 沒有記到這次複製(${escapeHtml(e.message)}),貼完以後下次只剩起士試算表一道檢查</div>`);
    }
    show(msgs);
    await new Promise(ok => setTimeout(ok, 1500));
  } finally {
    btn.textContent = orig;
    btn.disabled = false;
  }
}

function cakeCopyBtn() {
  return document.querySelector('[onclick^="copyCakeSheet"]');
}

function cakeForceCopy() {
  if (!confirm("重複檢查沒做完,複製的資料可能有已經貼過的單。\n確定要複製?貼之前請自己對一下訂單編號。")) return;
  const btn = cakeCopyBtn();
  if (btn) copyCakeSheet(btn, true);
}

function cakeRecopy(ids) {
  if (!confirm(`確定起士試算表上「真的沒有」這 ${ids.length} 張單?\n${ids.join("\n")}\n\n按確定會把它們重新複製,貼錯就會重複出單。`)) return;
  ids.forEach(id => cakeForceIds.add(String(id)));
  const btn = cakeCopyBtn();
  if (btn) copyCakeSheet(btn);
}

// 統計字卡 → 讀 D1 的清單,按月份分頁(新的月份在前面),可以下載 Excel(每個月一張工作表)
// 資料不會自動刪(使用者 2026-10-30、2026-11-18 都說不要刪),要刪只能自己勾選
let cakeOrdersCache = [];
let cakeMonth = "";   // 目前看的月份「2026/11」

const cakeMonthOf = o => String(o.date || "").replace(/-/g, "/").slice(0, 7) || "未填日期";

async function openCakeList() {
  document.getElementById("attnTitle").textContent = CAKE_CATEGORY;
  const hintEl = document.getElementById("attnHint");
  hintEl.textContent = "起士公爵出貨,按「上傳包貨平台與試算表」時存進來的,不會自動刪。收件人資料在下面「廠商對照」按「複製成試算表格式」。";
  hintEl.hidden = false;
  document.getElementById("attnCount").textContent = "";
  document.getElementById("attnLabelBtn").hidden = true;
  document.getElementById("attnSheetBtn").hidden = false;
  const xlsBtn = document.getElementById("attnExcelBtn");
  xlsBtn.hidden = false;
  xlsBtn.disabled = true;
  const delBtn = document.getElementById("attnDeleteBtn");
  delBtn.hidden = false;
  delBtn.disabled = true;
  delBtn.textContent = "刪除勾選";
  const box = document.getElementById("attnBody");
  box.innerHTML = `<div class="attn-empty">讀取中…</div>`;
  document.getElementById("attnModal").classList.add("show");
  try {
    const res = await fetch(getGsUrl(), {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "getCakeOrders" }),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || "未知錯誤");
    cakeOrdersCache = data.orders || [];
    const months = cakeMonths();
    if (!months.includes(cakeMonth)) cakeMonth = months[0] || "";
    xlsBtn.disabled = cakeOrdersCache.length === 0;
    renderCakeList();
  } catch (e) {
    box.innerHTML = `<div class="attn-empty">讀取失敗:${escapeHtml(e.message)}</div>`;
  }
}

function cakeMonths() {
  return [...new Set(cakeOrdersCache.map(cakeMonthOf))].sort().reverse();
}

function selectCakeMonth(m) {
  cakeMonth = m;
  renderCakeList();
}

function renderCakeList() {
  const box = document.getElementById("attnBody");
  const months = cakeMonths();
  const orders = cakeOrdersCache.filter(o => cakeMonthOf(o) === cakeMonth);
  const qty = orders.reduce((n, o) => n + (parseInt(o.qty, 10) || 0), 0);
  document.getElementById("attnCount").textContent = cakeOrdersCache.length
    ? `${cakeMonth} ${orders.length} 筆 / ${qty} 個 · 全部 ${cakeOrdersCache.length} 筆` : "";
  if (!cakeOrdersCache.length) {
    box.innerHTML = `<div class="attn-empty">還沒有${CAKE_CATEGORY}訂單</div>`;
    return;
  }
  const tabs = `<div class="cake-month-tabs">${months.map(m =>
    `<button type="button" class="cake-month-tab${m === cakeMonth ? " active" : ""}" onclick="selectCakeMonth('${escapeHtml(m)}')">${escapeHtml(m)}</button>`).join("")}</div>`;
  box.innerHTML = tabs +
    `<div class="attn-checkall" onclick="cakeRowClick(event, this)"><input type="checkbox" id="cakeCheckAll" onchange="cakeCheckAll(this.checked)">全選(這個月)</div>` +
    orders.map(o => `
      <div class="attn-row checkable" onclick="cakeRowClick(event, this)">
        <input type="checkbox" class="cake-check" value="${escapeHtml(o.key)}" onchange="cakeCheckChanged()">
        <span class="attn-date">${escapeHtml(o.date)}</span>
        <span class="attn-sn">${escapeHtml(o.orderId)}</span>
        <span class="attn-note">${escapeHtml(o.item)} x${escapeHtml(o.qty)}</span>
      </div>`).join("");
  cakeCheckChanged();
}

// 下載 Excel:每個月一張工作表(舊的月份在前),最後一列是當月合計。只有訂單編號/品項/數量,沒有個資
function downloadCakeExcel() {
  if (!cakeOrdersCache.length) return;
  const wb = XLSX.utils.book_new();
  cakeMonths().slice().reverse().forEach(m => {
    const list = cakeOrdersCache.filter(o => cakeMonthOf(o) === m)
      .slice().sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.orderId).localeCompare(String(b.orderId)));
    const total = list.reduce((n, o) => n + (parseInt(o.qty, 10) || 0), 0);
    const aoa = [["日期", "訂單編號", "品項", "數量"],
      ...list.map(o => [o.date, String(o.orderId), o.item, parseInt(o.qty, 10) || 0]),
      ["", "", "合計", total]];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = [{ wch: 12 }, { wch: 22 }, { wch: 34 }, { wch: 6 }];
    XLSX.utils.book_append_sheet(wb, ws, m.replace("/", "-"));   // 工作表名稱不能有「/」
  });
  XLSX.writeFile(wb, `${CAKE_CATEGORY}_${todayStr()}.xlsx`);
}

// ---- 勾選刪除(使用者 2026-10-30)----
// 整列都能點(用 div 不用 label:.modal label 有全域樣式會把版面弄亂)
function cakeRowClick(ev, row) {
  if (ev.target.tagName === "INPUT") return;
  const box = row.querySelector("input");
  box.checked = !box.checked;
  box.dispatchEvent(new Event("change"));
}

function cakeCheckedKeys() {
  return [...document.querySelectorAll("#attnBody .cake-check:checked")].map(x => x.value);
}

function cakeCheckChanged() {
  document.querySelectorAll("#attnBody .cake-check").forEach(x => x.closest(".attn-row").classList.toggle("checked", x.checked));
  const n = cakeCheckedKeys().length;
  const btn = document.getElementById("attnDeleteBtn");
  btn.disabled = n === 0;
  btn.textContent = n ? `刪除勾選(${n})` : "刪除勾選";
}

function cakeCheckAll(on) {
  document.querySelectorAll("#attnBody .cake-check").forEach(x => { x.checked = on; });
  cakeCheckChanged();
}

async function deleteCheckedCakes() {
  const keys = cakeCheckedKeys();
  if (!keys.length) return;
  if (!confirm(`確定刪除 ${keys.length} 筆${CAKE_CATEGORY}訂單?刪掉就救不回來。`)) return;
  const btn = document.getElementById("attnDeleteBtn");
  btn.disabled = true;
  btn.textContent = "刪除中…";
  try {
    const res = await fetch(getGsUrl(), {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "deleteCakeOrders", keys }),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || "未知錯誤");
  } catch (e) {
    alert("刪除失敗:" + e.message);
  }
  openCakeList();   // 重新讀一次,畫面跟 D1 對齊
}

// ===================================================================
// 起士公爵的物流單號(2026-11-18)
//   - 起士在他們試算表 C 欄「宅配單號(起士填寫)」填黑貓單號
//   - 物流單號回填頁可以直接讀線上的起士試算表(不用下載檔案),配對進 LINE 物流單號表
//   - 2026-11-20 使用者:單號不用記到 D1、貓咪秘書也不要提醒(廠商自己會提醒),那兩段已拿掉
// 只讀 G 欄訂單編號 + C 欄宅配單號,不讀個資;瀏覽器直接讀(試算表是公開檢視),不經伺服器
// ===================================================================
// 回傳 Map<訂單編號, 物流單號>,只放起士已經填了單號的(全部月份分頁)
async function fetchCakeSheetTracking() {
  const { rows, missing } = await fetchCakeSheetAll();
  if (missing.length) console.warn("[起士試算表] 找不到分頁:", missing);
  const map = new Map();
  rows.forEach(([id, t]) => { if (id && t) map.set(id, t.replace(/\.0$/, "")); });
  return map;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { cakeItemLabel, buildCakeRows, buildCakeSheet, cakeSheetMonths, parseCsv };
}
