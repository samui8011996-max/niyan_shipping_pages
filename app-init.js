// ===================================================================
// 頁面載入後的 DOM 事件綁定(必須排在最後,確保用到的函式都已載入)
// ===================================================================
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeSettings();
});

document.getElementById("returnDate").value = todayStr("-");

// 打開時回到上次看的分頁(第一次用是 LINE禮物),順便把平台資訊列畫出來
(() => {
  let last = null;
  try { last = localStorage.getItem("lastTab"); } catch (e) {}
  if (!switchTab(last || "line")) switchTab("line");   // 存的值認不得(改版前的舊分頁名)就回 LINE禮物
})();

// 農場新訂單數(只查這一次,沒輸入過密碼就不查)
if (!document.getElementById("tab-farm").classList.contains("active")) loadFarmOrders(true);

// 印單按鈕旁的紙張下拉 → 分割按鈕(要在下面「記住上次選擇」之前,值才會同步到箭頭提示)
setupSplitButtons();

// 出貨小助手貓(右邊那隻招福貓,每 2 小時提醒看蝦皮訊息)
setupGuideCat();

// 農場新訂單／取消的即時通知(要用到貓的通知功能,排在後面)
setupFarmNews();

// 品項簡寫:先畫出空白提示
renderAbbr();

// 出貨單紙張格式:記住這台瀏覽器上次選的(預設黑貓熱感應)
(() => {
  let s = null, o = null;
  try { s = localStorage.getItem("shopeeFormat2"); o = localStorage.getItem("offshoreFormat2"); } catch (e) {}   // 離島、蝦皮改預設 4x6 時換了鍵名,舊的選擇不沿用(蝦皮 2026-11-11 起全部印 4x6)
  setShopeeFormat(s || "4x6");
  if (o) setOffshoreFormat(o);
  let p = null;
  try { p = localStorage.getItem("pinkoiFormat"); } catch (e) {}
  if (p) setPinkoiFormat(p);
})();

document.getElementById("fileInput").addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;
  setFileDisplays(file.name);
  handleFile(file);
});
document.getElementById("zonedFileInput").addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;
  setFileDisplays(file.name);
  handleFile(file, "zonedStatus");
});
document.getElementById("zonedPdfInput").addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const d = document.getElementById("zonedPdfDisplay");
  d.textContent = file.name;
  d.classList.remove("empty"); d.classList.add("has-file");
  handleZonedPdf(file);
});
document.getElementById("lineTemplateInput").addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const d = document.getElementById("lineTemplateDisplay");
  d.textContent = file.name;
  d.classList.remove("empty"); d.classList.add("has-file");
  handleLineTemplate(file);
});
document.getElementById("bcDetailInput").addEventListener("change", (e) => {
  const files = [...e.target.files];
  if (!files.length) return;
  handleBcDetailFiles(files);   // 可以一次放好幾個(黑貓明細 + 起士公爵),累加
  e.target.value = "";          // 同一個檔再選一次也要觸發
});

// 蝦皮出貨(BETA):裝箱單和熱感應單共用一個欄位,依副檔名自己分。
// 檔名顯示由 shopee-label.js 自己處理(要順便顯示筆數/頁數),
// 所以這裡不用 setFileDisplays —— 那支是給 tab1/分區列印共用同一份總表用的
document.getElementById("shopeeInput").addEventListener("change", (e) => {
  onShopeeFiles(e.target.files);
});
document.getElementById("webInput").addEventListener("change", (e) => {
  onWebFile(e.target.files[0]);
});
document.getElementById("pinkoiInput").addEventListener("change", (e) => {
  onPinkoiFile(e.target.files[0]);
});
document.getElementById("marheInput").addEventListener("change", (e) => {
  onMarheFile(e.target.files[0]);
});
document.getElementById("marheBcDetailInput").addEventListener("change", (e) => {
  onMarheBcDetail(e.target.files[0]);
});

// ---------------------------------------------------------------
// 拖曳上傳:每個檔案欄位所在的整張卡片都能放。
// 副檔名不對會擋下來並在該分頁的狀態列說明,不會安靜地什麼都沒發生 ——
// 沒有回饋的話,人只會以為系統壞了,然後再拖一次。
// ---------------------------------------------------------------
const DROP_ZONES = [
  { input: "fileInput",         accept: [".xlsx", ".xls"], status: "status" },
  { input: "zonedFileInput",    accept: [".xlsx", ".xls"], status: "zonedStatus" },
  { input: "zonedPdfInput",     accept: [".pdf"],          status: "zonedStatus" },
  { input: "lineTemplateInput", accept: [".xlsx"],         status: "logisticsStatus" },
  { input: "bcDetailInput",     accept: [".xlsx", ".xls"], status: "logisticsStatus" },
  { input: "shopeeInput",       accept: [".xlsx", ".xls", ".pdf", ".gif", ".png", ".jpg", ".jpeg"], status: "shopeeStatus" },
  { input: "webInput",          accept: [".pdf", ".xls", ".xlsx"], status: "webStatus" },
  { input: "pinkoiInput",       accept: [".csv", ".tsv", ".txt"], status: "pinkoiStatus" },
  { input: "marheInput",        accept: [".xls", ".xlsx"], status: "marheStatus" },
  { input: "marheBcDetailInput", accept: [".xls", ".xlsx"], status: "marheTrackStatus" },
];

DROP_ZONES.forEach(({ input, accept, status }) => {
  const el = document.getElementById(input);
  if (!el) return;
  const card = el.closest(".card") || el.parentElement;
  setupDropZone(card, {
    accept,
    // 丟進來的檔案直接餵回原本的 input,後面的 change 處理就完全共用,
    // 不用為了拖曳再寫一套載入流程
    onFiles: (files) => {
      const dt = new DataTransfer();
      files.forEach(f => dt.items.add(f));
      el.files = dt.files;
      el.dispatchEvent(new Event("change"));
    },
    onReject: (names) => {
      const box = document.getElementById(status);
      if (!box) return;
      box.textContent = "這幾個檔案格式不對,只收 " + accept.join(" / ") + ":" + names.join("、");
      box.className = "status error";
    },
  });
});
