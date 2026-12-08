# 出貨幫手（niyan_shipping）工作規則

回覆一律用繁體中文。

## 新增商品時，一定要順便規劃印單簡寫

使用者在任何平台（蝦皮、LINE 禮物、官網 SHOPLINE、瑪黑、Pinkoi…）新增或上架商品時，
**同一次工作裡就要把出貨幫手的印單簡寫規劃好**，不要等出貨印單時才發現印錯或印成「?」。

### 步驟

1. **先定貨號**：蝦皮用「主商品貨號」（例：`XMAS26-HAT`），LINE 用商品編號，官網/瑪黑用各自貨號。
   規則一律掛在貨號上，不比對標題（標題常改，貨號不改）。
2. **跟使用者一起決定簡寫**，照這個順序組（沒有的段落就省略）：
   `[包裝前綴] [主體+尺寸] [顏色+款式] [星座] [+買家選的精油/加購] [+附贈/內容物] x數量`
   - 包裝特殊的要標：禮盒款 `【聖誕禮盒】`、福袋印名稱 `【聖誕福袋】`
   - 附贈品一定要印，不然會漏放：例 `+附聖誕帽`、`+木片`、`+聖誕雷雕木片`（跟一般木片不同要寫清楚）
   - 顏色一個字（黃粉綠黑白灰）、款式一個字（金/福）、精油寫全名
3. **改對應的規則表**：
   | 平台 | 檔案 | 表 |
   |---|---|---|
   | 蝦皮 | `shopee-shortcode.js` | `SC_SKU_RULES`（欄位：`prefix` / `item` / `size` / `style` / `extra` / `dropAddons`） |
   | LINE 禮物 | `keyword-rules.js` | `LINE_NOTE_RULES`（`short` / `title` / `extra` / `addonRaw`…） |
   | 官網 | `web-shortcode.js` | `WEB_SKU_RULES` |
   | 瑪黑 | `marhe-shortcode.js` | `MARHE_SKU_RULES` |
4. **新字要進字型**：簡寫用到新字 → 加進 `SHOPEE_CODE_CHARS`，重跑 `build-shopee-font.py`，兩個一起 commit；沒做的話熱感應單會印成 □。
5. **實測**：用 node 直接呼叫 build 函式，把每個規格跑一次，確認不是 `unknown`、沒有 □，例如：
   ```
   node -e "const {buildShortCode}=require('./shopee-shortcode.js');console.log(buildShortCode({'商品名稱':'…','規格設定':'招財黃,金運','主商品貨號':'XMAS26-HAT','數量':1}).compact)"
   ```
6. **列表給使用者看「商品 → 印出來的樣子」，使用者說 OK 才 commit / push**（這個 repo 是線上正在用的出貨工具）。
   commit 只放這次改的檔案，工作目錄裡別人未提交的修改不要一起帶進去。

### 已規劃過的例子（2026 聖誕檔期）

| 貨號 | 印出 |
|---|---|
| XMAS26-HAT | `胖胖貓(大)黃金+附聖誕帽 x1` |
| XMAS26-PAIR-S | `【聖誕禮盒】胖胖貓(小)綠一對+聖誕雷雕木片 x1` |
| XMAS26-FRESH / FLORAL | `【聖誕禮盒】胖胖貓(小)黃金+甜橙+聖誕雷雕木片 x1` |
| XMAS26-TETRAPOD / GIFT-TETRAPOD | `【聖誕禮盒】消波塊4.5cm+薰衣草 x1` |
| XMAS26-LUCKYBAG | `【聖誕福袋】 x1` |
