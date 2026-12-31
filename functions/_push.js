// ===================================================================
// 網頁推播(2026-12-31):隱倉有新單就推到平板,Chrome 沒開後台、螢幕鎖著也會跳通知
// 標準 Web Push:內容加密 RFC 8291(aes128gcm)、寄件人簽章 RFC 8292(VAPID),全部用內建 WebCrypto,不裝套件。
// 金鑰第一次用到時自動產生,存在 cafe_settings「推播金鑰」。刪掉的話每台裝置都要重新開啟通知。
// ===================================================================
const enc = new TextEncoder();
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const EC = { name: 'ECDH', namedCurve: 'P-256' }, SIGN = { name: 'ECDSA', namedCurve: 'P-256' };

// 只送到瀏覽器廠商的推播主機,別的網址一律不收
const HOSTS = /(^|\.)(googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/;
export function cleanSub(s) {
  try {
    const u = new URL(s.endpoint);
    if (u.protocol !== 'https:' || !HOSTS.test(u.hostname) || s.endpoint.length > 1000) return null;
    const p = unb64u(s.keys.p256dh), a = unb64u(s.keys.auth);
    return p.length === 65 && p[0] === 4 && a.length === 16 ? { endpoint: s.endpoint, p256dh: b64u(p), auth: b64u(a) } : null;
  } catch (_) { return null; }
}

export async function vapid(DB) {
  const get = () => DB.prepare('SELECT "內容" AS v FROM cafe_settings WHERE "名稱" = \'推播金鑰\'').first();
  let r = await get();
  if (!r) {
    const k = await crypto.subtle.generateKey(SIGN, true, ['sign', 'verify']);
    const v = { pub: b64u(await crypto.subtle.exportKey('raw', k.publicKey)), jwk: await crypto.subtle.exportKey('jwk', k.privateKey) };
    await DB.prepare('INSERT OR IGNORE INTO cafe_settings ("名稱", "內容") VALUES (\'推播金鑰\', ?)').bind(JSON.stringify(v)).run();
    r = await get();   // 兩台同時第一次開也只會留一組
  }
  return JSON.parse(r.v);
}

async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}
async function encrypt(sub, msg) {
  const to = unb64u(sub.p256dh), salt = crypto.getRandomValues(new Uint8Array(16));
  const me = await crypto.subtle.generateKey(EC, true, ['deriveBits']);
  const from = new Uint8Array(await crypto.subtle.exportKey('raw', me.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', to, EC, false, []) }, me.privateKey, 256));
  const ikm = await hkdf(unb64u(sub.auth), shared, cat(enc.encode('WebPush: info\0'), to, from), 32);
  const key = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const iv = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt']);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, cat(enc.encode(msg), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0, 65]), from, body);
}
async function auth(v, endpoint) {
  const part = o => b64u(enc.encode(JSON.stringify(o)));
  const t = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'https://hihifarmhoulong.com' })}`;
  const k = await crypto.subtle.importKey('jwk', v.jwk, SIGN, false, ['sign']);
  return `vapid t=${t}.${b64u(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k, enc.encode(t)))}, k=${v.pub}`;
}

// 推給一台或全部;裝置已經關掉通知的(404/410)順便刪掉。回傳成功幾台
export async function pushAll(DB, data, only) {
  const rs = only ? { results: [only] } : await DB.prepare('SELECT endpoint, p256dh, auth FROM cafe_push').all();
  const subs = rs.results || [];
  if (!subs.length) return 0;
  const v = await vapid(DB);
  const done = await Promise.all(subs.map(async s => {
    try {
      const r = await fetch(s.endpoint, {
        method: 'POST', body: await encrypt(s, JSON.stringify(data)),
        // high = 平板在休眠也馬上叫醒;TTL = 平板沒網路時最多留 1 小時
        headers: { Authorization: await auth(v, s.endpoint), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '3600', Urgency: 'high' },
      });
      if (r.status === 404 || r.status === 410) await DB.prepare('DELETE FROM cafe_push WHERE endpoint = ?').bind(s.endpoint).run();
      else if (!r.ok) console.error('推播失敗', r.status, (await r.text()).slice(0, 200));
      return r.ok;
    } catch (e) { console.error('推播失敗', e.message); return false; }
  }));
  return done.filter(Boolean).length;
}
