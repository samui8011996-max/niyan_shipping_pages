// ===================================================================
// 蝦皮出貨工具:把「商品名稱 + 規格」自動縮寫成印在熱感應單上的撿貨代號。
//
// 代號長什麼樣(由左到右,沒有的就整段省略):
//   [【雷雕】] [主體+尺寸] [顏色+款式] [星座] [+加購]
//   例:  【雷雕】星座貓 獅子座 +木
//        貓小 黃金 +寶
//        獅子貓 +茶樹
//        消波塊4.5cm
//
// 為什麼不是直接砍商品名稱:賣場標題塞滿行銷字(【開店送禮,蝦皮限定優惠】…),
// 真正撿貨要看的四件事 —— 拿哪個公仔、哪個尺寸、哪個顏色/款式、要不要加購 ——
// 分散在標題和規格兩欄,而且同一件事有好幾種寫法,所以一律「抽特徵再重組」。
//
// 認不出來的欄位會留一個「?」,代表這筆要人工看過並補規則,不是靜靜印一個錯代號。
// ===================================================================

// ===================================================================
// 可以印出來的全部字元(唯一來源)。
// 除了規則會產生的代號用字,還包含實際商品名稱/規格出現過的字,以及現場手寫備註
// 常用的字 —— 因為預覽可以按「編輯」自己改文字,不在這個表裡的字會印成「□」。
//
// 為什麼要維護這個清單:pdf-lib 在前端對中文字型做 subset 會隨機掉字
// (實測「貓」「大」「右」「粉」印不出來,同一行的「黃」「金」卻正常),
// 所以改成「離線先把字型切成只含這些字」→ 執行時用 subset:false 整包嵌進去。
// 字型檔 shopee-code-font.ttf 就是照這個字串切出來的,用 build-shopee-font.py 重建。
//
// ⚠ 改了縮寫規則、加了新顏色/新品項/新精油,一定要:
//    1. 把新字加進這裡  2. 重跑 build-shopee-font.py  3. 兩個都 commit
//    沒重建的話,新字在熱感應單上會印成「□」(不會靜靜消失,列印前就看得出來)。
// ===================================================================
const SHOPEE_CODE_CHARS = "笑歪耳風順眼里千屋避躲虎老氣熊鷹頭磚龍藍樟燭蠟翁倒米景盆卡賀花永祖媽提柑草葵竺精紛繽】【票發印不皮蝦編訂號流物*額總合胖瘦消波蟾蜍犬守宮兔馬雙喵團圓貓組財富大中小對六黑黃粉綠白灰金福左右牡羊座牛子巨蟹獅處女天秤蠍射手摩羯水瓶魚掌木寶霜油玫瑰薰衣佛茶樹甜橙檸檬雕查無商品資料此單件共□0123456789xX+-./,()[]:; abcdefghijklmnopqrstuvwyzABCDEFGHIJKLMNOPQRSTUVWYZ?!一上交人任住你健備優元公出分到刻加化原可名咬場塊士多奔套好字宅定客室家寄市帳幣底店康廚式心快怪惠惱意愛感戀所招換搞擇擋收文方日旺星有格樂標款泥淨清準炭為然煩片狗猫生療癒登盒研祝禪禮秋粽純結續者自色英萬製規請謝護貨賓賣購辦送速運選部配錢鍊長門開限陸隔雷項預顏首騰！，｜急補缺退改註贈另特別只剩等待已未少個袋條支顆張包裝箱破損重服確認留言注先後再同樣碼面取超付現明今期二三四七八九十的了和或與跟要沒是非否需拆貼紙帶封膠";

// 每一列都會呼叫,每次重建 Set 太浪費,建一次就好
let SC_CHAR_SET = null;
function scCharSet() {
  if (!SC_CHAR_SET) {
    // 以字型「實際含有的字」為準(shopee-code-chars.js,由 build-shopee-font.py 產生)。
    // SHOPEE_CODE_CHARS 只是規則自己會用到的字,現在字型切到 Big5 常用字,範圍大得多 ——
    // 拿它來判斷會把一堆印得出來的字誤判成缺字。獨立跑測試時沒載到那支才退回來用。
    const src = (typeof SHOPEE_FONT_CHARS !== "undefined") ? SHOPEE_FONT_CHARS : SHOPEE_CODE_CHARS;
    SC_CHAR_SET = new Set(src.split(""));
  }
  return SC_CHAR_SET;
}

// 認不出來的品項不要印「?」,改成照印品名(拿掉【…】行銷字),至少撿貨的人看得懂是什麼。
// 寫法跟官網 buildWebShortCode 的退路一致(使用者 2026-10-22:不管哪個平台都不要只印問號)。
function scPlainName(name) {
  const s = String(name ?? "").trim();
  return s.replace(/【[^】]*】/g, "").replace(/\s+/g, " ").trim() || s;
}

// 字型沒有的字一律換成 □ —— 缺字要在紙上看得見,不能默默印成空白
function sanitizeCode(text) {
  const ok = scCharSet();
  return String(text ?? "").split("").map(c => (ok.has(c) ? c : "□")).join("");
}

// 印不出來的字有哪些(不重複)。手動編輯代號時要當場告訴人,不然只會在紙上看到 □
function unsupportedChars(text) {
  const ok = scCharSet();
  const bad = [];
  for (const c of String(text ?? "")) {
    if (!ok.has(c) && !bad.includes(c)) bad.push(c);
  }
  return bad;
}

// 星座清單:獨立跑測試時 shipping-core.js 不一定載入,所以自己備一份
const SC_ZODIAC = (typeof ZODIAC_SIGNS !== "undefined") ? ZODIAC_SIGNS
  : ["牡羊座", "金牛座", "雙子座", "巨蟹座", "獅子座", "處女座", "天秤座", "天蠍座", "射手座", "摩羯座", "水瓶座", "雙魚座"];

// 顏色:六個正式色名 → 一個字。順序有意義,「備長炭黑/炭錢黑」要排在「黑」之前
const SC_COLORS = [
  [/一套六色|六色任選/, "六"],
  [/備長炭黑|炭錢黑|炭黑|備長炭/, "黑"],
  [/招財黃|黃金運/,       "黃"],
  [/戀愛粉/,             "粉"],
  [/健康綠/,             "綠"],
  [/純淨白/,             "白"],
  [/清水灰|清水色/,       "灰"],
];

// 裝飾公仔線(媽祖/龍寶寶/盆景/躲避屋…)的顏色名稱比胖胖貓那組雜,獨立一張表,
// 不跟 SC_COLORS 混在一起 —— 那組是刻意收斂到六個正式色名,混進來會讓既有商品誤判。
const SC_COLORS_DECOR = [
  [/北歐白/,       "白"],
  [/桃花粉|櫻花粉/, "粉"],
  [/矢車藍/,       "藍"],
  [/灰藍/,         "灰"],
  [/清水灰/,       "灰"],
  [/純淨白/,       "白"],
  [/戀愛粉/,       "粉"],
  [/招財黃/,       "黃"],
  [/備長炭黑|炭錢黑/, "黑"],
  [/健康綠/,       "綠"],
  [/[,，(（]米[,，)）]|^米$/, "米"],
  // 不倒翁有「黑白一對」這個選項(一隻黑一隻白,不是只有黑),一定要放在單字黑/白
  // fallback 之前,不然會被比對成「只有黑」,包貨漏抓一隻
  [/黑白一對|黑白對/, "黑白對"],
  // 這幾個裝飾品有時規格欄只寫單一個字(不像胖胖貓要求全名),放在最後面,
  // 前面比對不到才會退到這裡,不會誤吃「炭錢黑」裡的「黑」
  [/黑/, "黑"], [/灰/, "灰"], [/黃/, "黃"], [/白/, "白"], [/粉/, "粉"], [/綠/, "綠"], [/藍/, "藍"],
];
function scColorDecor(s) {
  const hit = SC_COLORS_DECOR.find(([re]) => re.test(s));
  return hit ? hit[1] : "";
}

// 款式只有金運/招福兩種,但「胖胖招財招福貓」這個品名本身就含「招福」兩字,
// 直接比對會讓每一筆都變成「招福」——所以只認「顏色後面緊接著款式」或規格欄的明確寫法
const SC_STYLE = { "金運": "金", "招福": "福", "福氣": "福" };

// 註:蝦皮的商品選項會寫「招財黃,右手金運」,但經確認左右手撿貨時用不到(款式已經決定了
// 是哪一隻),所以只拿它來判斷金運/招福(見 scStyle),不印進代號。

// 精油名稱縮到兩個字,印在 4x6 上才不會擠掉其他欄位
// 精油一律寫全名(使用者 2026-09-22 指定)。原本縮成兩個字是為了省寬度,
// 但「玫瑰」「佛手」這種半截的名字在現場容易念錯拿錯,字級自己會縮,不差這幾個字。
const SC_OILS = [
  [/玫瑰天竺葵|玫瑰/, "玫瑰天竺葵"],
  [/薰衣草/,         "薰衣草"],
  [/佛手柑/,         "佛手柑"],
  [/茶樹/,           "茶樹"],
  [/甜橙/,           "甜橙"],
  [/檸檬/,           "檸檬"],
];

// 依「主商品貨號」套用的特例。賣場標題三天兩頭改,貨號不會,所以能認貨號就別去比對標題。
// 每一項都是可選的:item 換掉主體名稱、size 覆寫尺寸(""=不印)、style 固定款式、
// dropAddons 拿掉多餘的加購字樣。
const SC_SKU_RULES = {
  // 【送禮首選】繽紛好運精油組 胖胖招財貓 (小)+精油 【交換禮物】
  // 現場叫「繽紛精油組」(跟【大小貓組】一樣用【】框起來,一眼看出是組合);這個賣場只出金運,顏色由買家選,只有一種尺寸所以不印尺寸。
  // 品名已經說了是精油組,再印一次「+油組」是廢話。
  "niyan_RedGiftBag": { item: "【繽紛精油組】", size: "", style: "金", dropAddons: ["油組"] },
  // 【送禮首選NO.1】胖胖招財招福貓:品名沒寫尺寸,說明寫高度 8cm = 大貓(2026-11-18 對過賣場說明)
  "FAT": { size: "(大)" },
  // ---- 2026 聖誕檔期(使用者 2026-12-02):禮盒款要讓包貨的人知道「裝聖誕禮盒」,
  // 大貓要記得附聖誕帽,福袋要印出名稱。prefix 印在最前面、extra 接在加購後面。
  // 聖誕大貓(大)附聖誕帽 → 胖胖貓(大)黃金+附聖誕帽(跟 LINE 322575749 同寫法)
  "XMAS26-HAT":      { extra: "+附聖誕帽" },
  // 一對(小)+原木片 → 【聖誕禮盒】胖胖貓(小)黃一對+聖誕雷雕木片(使用者 2026-12-08:盒裡是聖誕雷雕木片,不是一般木片)
  "XMAS26-PAIR-S":   { prefix: "【聖誕禮盒】", extra: "+聖誕雷雕木片" },
  // 清新/芬芳精油禮盒,盒裡的是「聖誕雷雕木片」(圖案隨機),不是一般木片
  // → 【聖誕禮盒】胖胖貓(小)黃金+佛手柑+聖誕雷雕木片
  "XMAS26-FRESH":    { prefix: "【聖誕禮盒】", extra: "+聖誕雷雕木片" },
  "XMAS26-FLORAL":   { prefix: "【聖誕禮盒】", extra: "+聖誕雷雕木片" },
  // 消波塊+精油(今年新賣場 + 去年的【聖誕節快樂】賣場)→ 【聖誕禮盒】消波塊4.5cm+薰衣草
  "XMAS26-TETRAPOD": { prefix: "【聖誕禮盒】" },
  "GIFT-TETRAPOD":   { prefix: "【聖誕禮盒】" },
  // 聖誕驚奇福袋:沒有規格,只印名稱,讓大家一看就知道是福袋
  "XMAS26-LUCKYBAG": { item: "【聖誕福袋】", size: "" },
};

function scSkuRule(row) {
  const sku = String(row["主商品貨號"] ?? "").trim();
  return (sku && SC_SKU_RULES[sku]) || null;
}

// 主體:比對順序 = specific → generic,「胖胖貓」那條一定要放最後,
// 不然消波塊/蟾蜍/招財犬這些非貓商品的標題裡若出現「招財」會被吃掉
// 組合商品在現場的叫法。要改名只動這裡 —— 但記得新用到的字要加進 SHOPEE_CODE_CHARS
// 並重跑 build-shopee-font.py,不然會印成「□」。
const SC_SET_LABEL = "【大小貓組】";

const SC_ITEMS = [
  // --- 獨立加購品(不掛在任何公仔底下的單賣項目,要排最前面,不然會被後面的廣義規則吃掉) ---
  // 木片:蝦皮寫「原木木片加購」,Pinkoi 寫「【台灣原木】木片」「【台灣樟木】樟木片」。
  // 樟木片要排在木片前面,不然會先被下面那條吃掉印成「木片」;
  // 「木片」那條不能放寬成單純的 /木片/ —— 組合商品名(…、原木片)裡也有這兩個字,會整組被認成木片。
  [/樟木片/,                              "樟木片"],
  [/原木木片加購|木片加購|台灣原木.*木片/, "木片"],
  [/送禮加購.*提袋|泥研製所提袋/, "提袋"],
  [/送禮加購.*賀卡|泥研製所賀卡/, "賀卡"],
  // 蝦皮寫「客製化雷雕…加購項目」,Pinkoi 寫「【雷雕加購(單隻)】此為加購項目請連同公仔一同下單」
  [/客製化雷雕.*加購項目|雷雕加購/, "加購"],   // 品名另外還有「雷雕」兩字,前面已經會印「雕」
  [/單方(?:純天然)?精油/,      "精油"],   // 寫成「檸檬精油」,精油名在 buildShortCode 的「精油」分支抽
  // --- 主力公仔線 ---
  [/消波塊/,                 "消波塊"],
  [/蟾蜍/,                   "蟾蜍"],
  // Pinkoi 的聯名賣場叫「炭錢帶財來富狗狗」,財/富 寫在規格欄(狗來財 / 狗來富)
  [/招財犬|旺旺招財犬|帶財來富狗狗|狗來[財富]/, "犬"],
  // 兩種兔子分開叫(使用者 2026-10-16):中秋發財兔 → 發財兔;兔兔公仔(你要我多可愛…)→ 可愛兔
  [/發財兔/,                 "發財兔"],
  [/兔兔公仔|多可愛/,         "可愛兔"],
  [/火箭兔/,                 "兔"],
  [/黑馬招財[猫貓]|奔富黑馬/, "馬貓"],
  [/雙喵組/,                 "雙喵"],
  // 「圓滾滾幸運貓團圓版」品名裡「團圓」兩字沒有跟「貓」黏在一起(…貓團圓版),
  // 原本只認literal「團圓貓」連續四字會漏抓,所以兩種寫法都收
  [/團圓貓|圓滾滾幸運貓團圓版/, "團圓"],
  [/不倒翁招財招福貓/,        "雙手貓"],   // 現場叫雙手貓,跟官網的圓滾滾幸運貓同一款(使用者 2026-10-21)
  [/永生花玻璃球/,            "永生花"],
  [/天后派對.*媽祖|白沙屯.*媽祖|媽祖公仔/, "媽祖"],
  [/龍年寶寶/,               "龍寶寶"],
  [/睫角守宮|守宮/,          "守宮"],     // 規格寫「黃-8公分」,印成 守宮8cm黃(跟官網 GECKO 的寫法一致)
  // 15 公分那隻細長的貓,現場叫「瘦貓」(使用者 2026-10-22),跟胖胖貓(巨)是不同商品
  [/巨大炭錢夠招財/,         "瘦貓"],
  // 蝦皮「【財源滾滾】招財貓招福貓」選項貨號 15C$/15CF,也是 15 公分那隻瘦貓(使用者 2026-10-27)
  [/財源滾滾/,               "瘦貓"],
  [/開幕盆栽|盆景公仔/,       "盆景"],
  [/香氛蠟燭/,               "客家圓樓"],   // 現場叫客家圓樓(使用者 2026-10-21)
  [/花磚盆/,                 "花磚盆"],
  [/幸運貓頭鷹|貓頭鷹/,       "貓頭鷹"],
  [/熊貓環保擴香石/,          "熊貓"],
  [/水泥胖胖福氣牛|福氣牛/,   "福氣牛"],
  [/虎氣旺旺老虎公仔|老虎公仔/, "老虎"],
  [/清水模躲避屋/,            "躲避屋"],
  [/山景名片座/,             "名片座"],
  [/千里眼與順風耳/,          "千里眼順風耳"],
  // 兩條「XX水泥招財貓」系列,命名方式不一樣(有沒有「水泥/炭錢」字樣),代表不同賣場,
  // 用不同代號避免現場搞混;順序沒差,品名互斥不會搶比對
  [/炭錢水泥招財貓/,          "炭錢貓"],
  [/招財貓招福貓/,            "招財貓招福貓"],
  // 蝦皮的「胖胖招財招福貓組(大…、小…、原木片)」是一次三件的組合,括號裡的大/小是內容物,
  // 不是可選尺寸 —— 要排在下面「胖胖…貓」那條之前,不然會被當成單隻貓
  [/胖胖[^,，]{0,8}貓組/,     SC_SET_LABEL],
  // 禮盒裡除了貓還有別的東西,只印「胖胖貓(小)」會讓撿貨的人漏拿(使用者 2026-11-18):
  // 聖誕擴香石禮盒 = 聖誕樹 + 胖胖貓(小) + 精油;口金包禮盒 = 口金包 + 胖胖貓(小)。
  // 尺寸已經寫在名稱裡,見 SC_ITEM_HAS_SIZE。一樣要排在「胖胖…貓」那條之前
  [/聖誕擴香石禮盒|聖誕樹\s*\+\s*胖胖/, "【聖誕禮盒】聖誕樹+胖胖貓(小)"],
  [/口金包/,                  "【口金包禮盒】胖胖貓(小)"],
  [/開運胖胖貓/,             "星座貓"],   // 星座貓跟胖胖貓是不同商品,不能混在一起叫;星座另外抽
  [/胖胖[^,，]{0,6}貓/,       "胖胖貓"],
];

// 主體名稱本身已經含尺寸的品項,不要再從品名抓一次 (小) 接在後面
const SC_ITEM_HAS_SIZE = new Set(["【聖誕禮盒】聖誕樹+胖胖貓(小)", "【口金包禮盒】胖胖貓(小)"]);

function scText(row) {
  return [row["商品名稱"], row["規格設定"], row["客製刻印選項"]]
    .map(s => String(s ?? "").trim())
    .filter(s => s && s !== "-")
    .join(" ");
}

// 「XX: 不加購」整段拿掉。沒加購 = 沒資訊,留著只會讓後面的加購比對誤判
function scStripNotBought(s) {
  return String(s ?? "").replace(/[,，]?\s*\+?[^,，:：]{1,12}[:：]\s*不加購/g, "");
}

function scColor(s) {
  const hit = SC_COLORS.find(([re]) => re.test(s));
  return hit ? hit[1] : "";
}

// 款式:規格欄的四種寫法 + 品名裡「顏色 款式」連寫,其餘一律不猜
function scStyle(spec, name) {
  // 「(大)」尺寸的胖胖貓有「一次買一隻金運一隻招福」的規格,寫成「金運招福一對」
  // (顏色寫在品名或規格開頭,跟這個詞分開),兩隻都印才不會讓人以為只出一隻
  if (/金運.{0,2}招福.{0,2}一對|招福.{0,2}金運.{0,2}一對/.test(spec)
    || /金運.{0,2}招福.{0,2}一對|招福.{0,2}金運.{0,2}一對/.test(name)) return "金福";
  let m = spec.match(/款式[:：]\s*(金運|招福)/)            // 款式: 招福
       || spec.match(/[左右]手(金運|招福)/)                // 蝦皮:招財黃,右手金運
       || spec.match(/[-－]\s*(金運|招福)/)                // 顏色-款式: 招財黃-金運
       || spec.match(/【(金運|招福)】/)                    // 規格: 招財黃【金運】
       || spec.match(/(金運|福氣)(?:招財貓|招福貓)/)        // 炭錢貓那條賣場:金運招財貓/福氣招福貓
       || spec.match(/(黃金運)/)                           // 規格: 黃金運
       // 規格欄單獨一格只寫「金運」/「招福」(蝦皮「胖胖招財招福貓(大)健康綠」選項就是這樣),
       // 或用逗號/空白跟顏色分開(清水灰,金運)。只看規格欄、不看品名,品名本身就含「招福」兩字
       || spec.match(/(?:^|[,，、\s])(金運|招福)(?=$|[,，、\s])/);
  if (m) return SC_STYLE[m[1]] || (m[1] === "黃金運" ? "金" : "");
  // 品名結尾常寫成「… 招財黃 金運」「… 戀愛粉 招福」「…招財黃金運X精油組」
  m = name.match(/(?:招財黃|戀愛粉|健康綠|純淨白|清水灰|炭錢黑|備長炭黑)\s*(金運|招福)/);
  if (m) return SC_STYLE[m[1]];
  // 單一款式的賣場規格欄是空的,款式只寫在品名(使用者 2026-11-18):
  // 胖胖招財貓 = 金運、胖胖招福貓 = 招福;「胖胖招財招福貓」兩款都有,只能看規格,不猜
  if (/胖胖招財貓/.test(name)) return "金";
  // 聖誕禮盒、口金包禮盒裡的是「胖胖金運貓」,只有金運一款(「胖胖金運招福貓」兩款都有,不吃這條)
  if (/胖胖金運貓/.test(name)) return "金";
  if (/胖胖招福貓/.test(name)) return "福";
  return "";
}

// 組合商品(「胖胖招財招福貓組(大胖胖金運貓招財黃、小胖胖金運招福貓、原木片)」)。
// 括號裡是固定的內容物,買家只能選其中一隻的顏色/款式,所以代號寫成:
//     【大小貓組】 + 固定那隻(大黃金) + 內附小物(+木) + 買家選的規格(+粉福)
//   → 【大小貓組】大黃金+木+粉福
// 固定那隻取括號內用「、」分開的第一項;它的品名是「金運貓」或「招福貓」只會出現一個,
// 所以這裡可以直接比對 —— 但第二項是「金運招福貓」兩個都有,不能這樣抓,
// 那一隻本來就是買家選的,由 spec 決定。
function scSetParts(name) {
  const inner = name.match(/[(（]([^)）]*[、,,][^)）]*)[)）]/);
  const out = { lead: "", wood: false, buyerSize: "" };
  if (!inner) return out;
  const pieces = inner[1].split(/[、,,]/).map(x => x.trim()).filter(Boolean);
  out.wood = pieces.some(x => /木片|原木/.test(x));
  const first = pieces[0] || "";
  let size = "";
  if (/大/.test(first)) size = "大";
  else if (/中/.test(first)) size = "中";
  else if (/小/.test(first)) size = "小";
  const color = scColor(first);
  const style = /金運/.test(first) ? "金" : (/招福/.test(first) ? "福" : "");
  out.lead = size + color + style;
  // 買家選的那隻尺寸只有品名第二項看得到(例如「小胖胖金運招福貓」),規格欄(spec)
  // 只有顏色/款式沒有尺寸 —— 不補這個的話,代號會只剩顏色款式,看不出要出哪個尺寸
  const second = pieces[1] || "";
  if (/大/.test(second)) out.buyerSize = "大";
  else if (/中/.test(second)) out.buyerSize = "中";
  else if (/小/.test(second)) out.buyerSize = "小";
  return out;
}

function scSize(name) {
  let size = "";
  if (/[(（]\s*大\s*[)）]|貓\s*[(（]大/.test(name)) size = "大";
  else if (/[(（]\s*中\s*[)）]/.test(name)) size = "中";
  else if (/[(（]\s*小\s*[)）]/.test(name)) size = "小";
  else if (/[(（]\s*巨(?:貓)?\s*[)）]/.test(name)) size = "巨";   // 「(巨貓)」「(巨)」(使用者 2026-10-21)
  if (/一對/.test(name)) size += "一對";   // 「中對」容易看成「中等款式對」,寫成「中一對」才清楚是一次兩隻
  return size ? "(" + size + ")" : "";
}

// 星座:規格欄「星座: 獅子座(7/23~8/22)」優先,其次品名裡「獅子座開運胖胖貓」。
// 「貓掌」是雷雕圖案選項裡混在星座欄位的值,不是星座,但撿貨一樣要看,所以照印
function scZodiac(spec, name) {
  if (/貓掌/.test(spec)) return "貓掌";
  let m = spec.match(/星座[:：]\s*([^,，(（]+)/);
  if (m) {
    const sign = SC_ZODIAC.find(z => m[1].includes(z));
    if (sign) return sign;
  }
  m = name.match(new RegExp("(" + SC_ZODIAC.join("|") + ")開運胖胖貓"));
  if (m) return m[1];
  return "";
}

// 加購:一律只看清掉「不加購」之後剩下的文字。
// 精油例外——品名寫「X 甜橙精油」而規格沒寫的賣場是有的,所以精油名兩邊都掃
function scAddons(spec, name, drop) {
  const out = [];
  if (/木片底座|＋?底座|\+底座/.test(spec) || /\+底座/.test(name)) out.push("木");
  if (/元寶/.test(spec) || /元寶/.test(name)) out.push("元寶");   // 使用者 2026-10-21:寫完整「元寶」,不要簡化成「寶」
  if (/護手霜/.test(name) || /護手霜/.test(spec)) out.push("護手霜");   // 寫完整,不簡化成「霜」(使用者 2026-11-30)
  if (/精油組/.test(name)) out.push("油組");
  const oil = SC_OILS.find(([re]) => re.test(spec) || re.test(name));
  if (oil) out.push(oil[1]);
  return drop && drop.length ? out.filter(x => !drop.includes(x)) : out;
}

// 主回傳:{ code, parts, unknown } —— unknown=true 代表有欄位認不出來,UI 要標出來給人看
function buildShortCode(row) {
  const name = String(row["商品名稱"] ?? "").trim();
  const rawSpec = String(row["規格設定"] ?? "").trim();
  const spec = scStripNotBought(rawSpec);
  const all = scStripNotBought(scText(row));

  const seg = [];
  let unknown = false;
  let setParts = null;   // 只有【大小貓組】這類組合商品會用到,先宣告讓後面的區塊也拿得到

  const rule = scSkuRule(row);
  if (rule && rule.prefix) seg.push(rule.prefix);
  // 品名有【好運禮盒】(非聖誕版,裝「財福滿盈」招財禮盒)也要印出來,不然跟一般單入分不出來(使用者 2026-12-08)
  else if (/好運禮盒/.test(name)) seg.push("【好運禮盒】");
  if (/雷雕/.test(all)) seg.push("【雷雕】");
  const itemHit = SC_ITEMS.find(([re]) => re.test(name));
  const item = (rule && rule.item) || (itemHit ? itemHit[1] : scPlainName(name));
  // 有貨號特例就不算認不出來 —— 那是我們自己指定的名字,不是猜的
  if (!itemHit && !(rule && rule.item)) unknown = true;

  // 消波塊、可愛兔看的是幾公分,不是尺寸/顏色/款式
  if (item === "消波塊" || item === "可愛兔") {
    const cm = all.match(/(\d+(?:\.\d+)?)\s*(?:cm|公分)/);
    // 「特大水泥消波塊」品名沒寫幾公分,不補的話跟一般消波塊印得一模一樣(使用者 2026-11-18)
    seg.push(item + (cm ? cm[1] + "cm" : (item === "消波塊" && /特大/.test(all) ? "特大" : "")));
  } else if (item === "犬") {
    // 同一個狗狗賣場也賣樟木片(Pinkoi 規格欄寫「原木樟木片」),那就不是狗
    if (/樟木片/.test(spec)) {
      seg.push("樟木片");
    } else {
      // 現場叫「財狗」「富狗」(使用者 2026-10-21)。財/富 先看規格欄再看品名 ——
      // Pinkoi 品名「炭錢帶財來富狗狗」兩個字都有,只看品名會一律變成富狗
      const dog = spec.match(/狗來([財富])/) || spec.match(/帶([財富])(?:狗|來)/)
        || spec.match(/(?:^|[,，、\s])([財富])(?=$|[,，、\s])/) || all.match(/([財富])狗狗/);
      seg.push((dog ? dog[1] : "") + "狗");
    }
  } else if (item === SC_SET_LABEL) {
    setParts = scSetParts(name);
    seg.push(SC_SET_LABEL + setParts.lead);
    if (!setParts.lead) unknown = true;   // 括號裡讀不出固定那隻 → 要人工看
    // 買家選的那隻(含尺寸)跟木片附件要接在顏色/款式後面印,這裡先不動 seg,
    // 留到下面共用的顏色/款式區塊、以及最後的木片區塊再補上,順序才會對
  } else if (item === "雙喵" || item === "團圓") {
    // 雙喵/團圓本來就是固定的「大+小」一組,品名裡的「(大金運+小招福)」是內容物說明,
    // 不是可選尺寸 —— 照 scSize 抓會變成「雙喵大」,反而看起來像有另一個小的版本。
    // 團圓版現場叫「雙手貓 … 三入」(使用者 2026-10-16 指定),「三入」接在顏色後面(見下方)
    seg.push(item === "團圓" ? "雙手貓" : item);
  } else if (item === "瘦貓") {
    // 這系列只有 15 公分一種,就是「巨」。品名寫「【巨大炭錢夠招財】…15公分」,
    // 沒有 (巨) 兩個字,scSize 抓不到,所以直接補上去(使用者 2026-10-22:寫成 瘦貓(巨)灰福,
    // 尺寸位置跟 胖胖貓(大)、雙手貓(中) 一致)
    seg.push("瘦貓(巨)");
  } else if (item === "守宮") {
    // 規格欄是「黃-8公分」這種寫法,尺寸在規格不在品名,跟龍寶寶同一個做法
    const cm = spec.match(/(\d+(?:\.\d+)?)\s*公分/) || all.match(/(\d+(?:\.\d+)?)\s*(?:公分|cm)/i);
    seg.push("守宮" + (cm ? cm[1] + "cm" : ""));
  } else if (item === "龍寶寶") {
    // 這個規格欄寫的是公分(黑,8公分),不是大中小,scSize 的括號比對抓不到
    const cm = spec.match(/(\d+(?:\.\d+)?)\s*公分/) || all.match(/(\d+(?:\.\d+)?)\s*公分/);
    seg.push("龍寶寶" + (cm ? cm[1] + "cm" : ""));   // 龍寶寶6cm黑(使用者 2026-10-21:尺寸要寫單位,統一用 cm)
  } else if (item === "千里眼順風耳") {
    // 這組沒有顏色/尺寸可選,規格欄寫的就是「千里眼」或「順風耳」本身,直接當代號用
    seg.push(/千里眼/.test(spec) ? "千里眼" : (/順風耳/.test(spec) ? "順風耳" : "千里眼順風耳"));
  } else if (item === "精油") {
    // 單買的精油寫成「檸檬精油」—— 原本的「精油+檸檬」看起來像加購(使用者 2026-10-15 指定)
    // 先看規格欄:品名常把整組都列出來(茶樹/檸檬/甜橙),直接比品名會抓到第一個
    const oil = SC_OILS.find(([re]) => re.test(spec)) || SC_OILS.find(([re]) => re.test(name));
    if (oil) seg.push(oil[1] + "精油");
    else { seg.push(scPlainName(name)); unknown = true; }
  } else {
    let size = (rule && rule.size !== undefined) ? rule.size
      : (SC_ITEM_HAS_SIZE.has(item) ? "" : scSize(name));
    // 雷雕加購的規格寫的是刻在哪一隻(6cm中貓/8cm大貓/15cm巨貓/樟木片),字數上限不同,
    // 只印「加購」看不出要刻哪個(使用者 2026-11-18)
    if (item === "加購") {
      if (/巨貓|15\s*cm/i.test(spec)) size = "(巨)";
      else if (/大貓|8\s*cm/i.test(spec)) size = "(大)";
      else if (/中貓|6\s*cm/i.test(spec)) size = "(中)";
      else if (/樟木片/.test(spec)) size = "樟木片";
    }
    // 胖胖貓同色一對寫成「胖胖貓(大)黃一對」(使用者 2026-10-19 指定),「一對」接在顏色後面,
    // 不寫進尺寸括號、也不寫「金福」—— 一對本來就是金運+招福各一隻
    if (item === "胖胖貓") size = size.replace("一對", "").replace("()", "");
    // 「8公分水泥擴香招財貓招福貓」現場叫瘦貓,寫成 瘦貓8cm(使用者 2026-10-27;15公分那隻是 瘦貓(巨))
    if (item === "招財貓招福貓" && /8\s*公分/.test(all)) seg.push("瘦貓8cm");
    else seg.push(item + size);
  }

  // 一對雷雕會把兩隻的顏色分開寫成「金運: 招財黃, 招福: 健康綠」,兩隻都要印
  const pair = spec.match(/金運[:：]\s*([^,，]+)/);
  const pair2 = spec.match(/招福[:：]\s*([^,，]+)/);
  if (pair && pair2) {
    seg.push(scColor(pair[1]) + "金+" + scColor(pair2[1]) + "福");
  // 馬貓沒有顏色可選,品名的「黑馬」會被當成顏色「黑」,所以也排除
  // 可愛兔有清水灰/炭錢黑兩色(蝦皮規格欄),要印顏色,所以不排除
  } else if (item !== "消波塊" && item !== "千里眼順風耳" && item !== "精油" && item !== "馬貓") {
    // 先試胖胖貓那組嚴格的六色表,比對不到才退而用裝飾公仔線的延伸色表
    // (北歐白/桃花粉/矢車藍/灰藍/米,還有單字黑/灰/黃/白/粉/綠/藍 的 fallback)
    const color = scColor(spec) || scColor(name) || scColorDecor(spec) || scColorDecor(name);
    let style = (rule && rule.style) || scStyle(spec, name);
    // 胖胖貓同色一對(規格或品名寫「一對」、或款式是金運招福一對)→ 顏色後面接「一對」
    if (item === "胖胖貓" && (/一對/.test(spec) || /一對/.test(name) || style === "金福")) style = "一對";
    // 組合商品的規格是買家挑的那一隻,要跟固定那隻區隔開,所以前面掛 +,
    // 尺寸(通常是「小」)只有品名的第二項看得到,規格欄沒有,要從 setParts 補回來
    if (color || style) {
      const prefix = item === SC_SET_LABEL ? "+" + (setParts ? setParts.buyerSize : "") : "";
      seg.push(prefix + color + style);
    }
  }

  if (item === "團圓") seg.push("三入");   // 雙手貓 黃 三入

  // 口金包禮盒:規格第二格是口金包的顏色(聖誕紅/閃耀黑),盒裡另外附小木片、小元寶(賣場說明的內容物)
  if (item === "【口金包禮盒】胖胖貓(小)") {
    const pouch = spec.match(/聖誕紅|閃耀黑/);
    seg.push("+" + (pouch ? pouch[0] : "") + "口金包+木片+元寶");
  }

  // 組合商品附的木片要排在「買家挑的那隻」後面才對得上使用者要的順序
  // (【大小貓組】大黃金+小灰福+木片),所以沒有跟 lead 放在同一個分支裡
  if (item === SC_SET_LABEL && setParts && setParts.wood) seg.push("+木片");

  // 老虎只靠左右手分辨是哪一隻,沒有金運/招福這套款式系統,所以額外加這段
  if (item === "老虎") {
    if (/一對/.test(spec)) seg.push("一對");   // 老虎黑一對+元寶(使用者 2026-10-21)
    else if (/右手/.test(spec)) seg.push("右");
    else if (/左手/.test(spec)) seg.push("左");
  }
  // 這組沒有顏色,規格欄直接寫「招財貓」/「招福貓」/「一組優惠(招財貓招福貓)」決定款式
  if (item === "招財貓招福貓") {
    const hasGold = /招財貓/.test(spec), hasBless = /招福貓/.test(spec);
    if (hasGold && hasBless) seg.push("金福");
    else if (hasGold) seg.push("金");
    else if (hasBless) seg.push("福");
  }
  // 瘦貓的款式寫在規格欄(備長炭招財貓 / 招福貓-15公分 / 招財朝福貓一對)
  if (item === "瘦貓") {
    // 財源滾滾那條的一對寫「一組優惠(招財貓招福貓)」
    if (/一對|一組|招財貓招福貓/.test(spec)) seg.push("一對");
    else if (/招財|金運/.test(spec)) seg.push("金");
    else if (/招福/.test(spec)) seg.push("福");
  }
  // 貓頭鷹有兩款是「造型」不同(歪頭/笑臉),不是顏色,顏色那組規則比對不到;
  // 炭錢黑/清水灰那兩款才是真的顏色,交給上面的一般顏色比對處理就好,這裡不用管
  if (item === "貓頭鷹") {
    if (/歪歪頭/.test(all)) seg.push("歪");
    else if (/笑瞇瞇/.test(all)) seg.push("笑");
  }

  const zodiac = scZodiac(spec, name);
  if (zodiac) seg.push(zodiac);

  let addons = scAddons(spec, name, rule && rule.dropAddons);
  // 單買精油的精油名已經寫在主體裡了,不要再掛一次「+檸檬」
  if (item === "精油") addons = addons.filter(a => !SC_OILS.some(([, n]) => n === a));
  if (addons.length) seg.push("+" + addons.join("+"));
  if (rule && rule.extra) seg.push(rule.extra);

  const qty = Number(row["數量"] ?? 1) || 1;
  const price = Number(String(row["價格"] ?? "").replace(/[^0-9.]/g, "")) || 0;
  const parts = seg.filter(Boolean);
  // code = 給畫面預覽看的(有空白比較好讀);compact = 印在紙上的(不留空白)。
  // 數量一律寫「 x數量」,1 也要寫(使用者 2026-10-15 指定,原本是「*1」)
  const code = parts.join(" ") + " x" + qty;
  const compact = parts.join("") + " x" + qty;
  return { code, compact, parts, qty, price, unknown: unknown || code.includes("?") };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { buildShortCode, sanitizeCode, unsupportedChars, SHOPEE_CODE_CHARS };
}
