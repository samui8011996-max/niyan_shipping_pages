// ===================================================================
// 遊戲名單(官網分頁,2026-10-30)
// niyan-game.pages.dev 的小遊戲領券時會留 Email,存在另一個 D1(game 資料庫的 game_leads 表)。
// 這裡只負責看:按「載入名單」→ /api getGameLeads → 列出來,可以複製全部信箱 / 下載 CSV。
//
// 信箱是客人個資,出貨小幫手又是誰都打得開的網址,所以要密碼(使用者 2026-10-30 選的):
// 密碼設在 Cloudflare Pages 的環境變數 LEADS_KEY,後端比對;這台瀏覽器輸入過一次就記在 localStorage。
// ===================================================================
const LEADS_KEY_STORE = "niyan-leads-key";
const LEADS_GAME_NAMES = { catch: "招財貓", xmas: "聖誕", zodiac: "星座", guess: "猜猜我是誰", color: "選色測驗", sheep: "新年數羊", temple: "喵神籤", other: "其他" };
// 選色測驗沒有分數,score 存測出來的顏色編號
const COLOR_RESULTS = ["", "招財黃", "戀愛粉", "健康綠", "炭錢黑", "純淨白", "清水灰"];
// 喵神籤的 score 存籤等
const FORTUNE_RESULTS = ["", "小吉", "吉", "中吉", "大吉", "超吉"];
const leadsResult = l => l.game === "color" ? (COLOR_RESULTS[l.score] || "") : l.game === "temple" ? (FORTUNE_RESULTS[l.score] || "") : `${l.score} 分`;
// 有排行榜的遊戲(2026-11-02 加):和名單同一次載入、同一把密碼
const BOARD_GAMES = [["xmas", "聖誕胖胖貓送禮"], ["sheep", "新年數羊"]];
let leadsCache = [];
let boardCache = {};

function leadsGetKey() {
  try { return localStorage.getItem(LEADS_KEY_STORE) || ""; } catch (e) { return ""; }
}
function leadsSetKey(k) {
  try { k ? localStorage.setItem(LEADS_KEY_STORE, k) : localStorage.removeItem(LEADS_KEY_STORE); } catch (e) {}
}

function leadsTime(ms) {
  const d = new Date(Number(ms) || 0);
  const p = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

async function loadGameLeads() {
  let key = leadsGetKey();
  if (!key) {
    key = (prompt("遊戲名單密碼(Cloudflare 設定的 LEADS_KEY):") || "").trim();
    if (!key) return;
  }
  setStatus("leadsStatus", "loading", "讀取中…");
  try {
    const res = await fetch(getGsUrl(), {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "getGameLeads", key }),
    });
    const data = await res.json();
    if (!data.ok) {
      if (data.badKey) leadsSetKey("");   // 密碼錯就忘掉,下次再問
      throw new Error(data.error || "未知錯誤");
    }
    leadsSetKey(key);
    leadsCache = data.leads || [];
    boardCache = data.scores || {};
    renderGameLeads();
    renderGameBoards();
    // 一個信箱玩幾款就幾筆
    const people = new Set(leadsCache.map(l => l.email)).size;
    setStatus("leadsStatus", "success", `✓ 共 ${leadsCache.length} 筆(${people} 個信箱) · 排行榜 ` +
      BOARD_GAMES.map(([g, n]) => `${n} ${(boardCache[g] || []).length} 人`).join("、"));
  } catch (e) {
    setStatus("leadsStatus", "error", "✗ " + e.message);
  }
}

function renderGameLeads() {
  const box = document.getElementById("leadsList");
  document.getElementById("leadsCopyBtn").disabled = !leadsCache.length;
  document.getElementById("leadsCsvBtn").disabled = !leadsCache.length;
  box.innerHTML = leadsCache.length ? leadsCache.map(l => `
    <div class="attn-row leads-row">
      <span class="attn-date">${escapeHtml(leadsTime(l.created_at))}</span>
      <span class="attn-note">${escapeHtml(l.email)}</span>
      <span class="attn-sn">${escapeHtml(LEADS_GAME_NAMES[l.game] || l.game || "")} · ${escapeHtml(leadsResult(l))}${l.src ? " · " + escapeHtml(l.src) : ""}${l.consent ? "" : " · 不收電子報"}</span>
    </div>`).join("") : `<div class="attn-empty">還沒有人留信箱</div>`;
}

function renderGameBoards() {
  document.getElementById("leadsBoard").innerHTML = BOARD_GAMES.map(([g, name]) => {
    const rows = boardCache[g] || [];
    return `
    <div class="leads-board">
      <div class="leads-board-title">${escapeHtml(name)} 排行榜</div>
      <div class="attn-list">${rows.length ? rows.map((r, i) => `
        <div class="attn-row board-row">
          <span class="attn-date">${i + 1}</span>
          <span class="attn-note">${escapeHtml(r.email)}</span>
          <span class="attn-sn">${escapeHtml(r.score)} 分 · ${escapeHtml(leadsTime(r.updated_at))}</span>
        </div>`).join("") : `<div class="attn-empty">還沒有人上榜</div>`}</div>
    </div>`;
  }).join("");
}

// 複製只給「同意收電子報」的信箱,一行一個,直接貼進電子報後台
function copyGameLeads() {
  // 同一個信箱玩過好幾款只複製一次
  const list = [...new Set(leadsCache.filter(l => l.consent).map(l => l.email))];
  navigator.clipboard.writeText(list.join("\n")).then(
    () => setStatus("leadsStatus", "success", `✓ 已複製 ${list.length} 個信箱(只含同意收電子報的)`),
    () => setStatus("leadsStatus", "error", "✗ 複製失敗,瀏覽器不讓寫剪貼簿"));
}

function downloadGameLeadsCsv() {
  const esc = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = [["Email", "遊戲", "最高分／結果", "來源", "同意電子報", "第一次玩"]]
    .concat(leadsCache.map(l => [l.email, LEADS_GAME_NAMES[l.game] || l.game, leadsResult(l), l.src || "", l.consent ? "是" : "否", leadsTime(l.created_at)]));
  const blob = new Blob(["﻿" + rows.map(r => r.map(esc).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `遊戲名單_${todayStr()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
