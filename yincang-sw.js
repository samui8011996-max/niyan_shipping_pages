// 隱倉後台的推播接收(yincang.html 按「新單通知」時註冊)。只管通知,不快取網頁。
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("push", e => {
  let d = {};
  try { d = e.data.json(); } catch (_) {}
  e.waitUntil(self.registration.showNotification(d.title || "隱倉咖啡 新訂單", {
    body: d.body || "", tag: d.tag || "cafe", renotify: true, requireInteraction: true,
    icon: "/logos/yincang-apple-touch-icon.png", vibrate: [300, 150, 300, 150, 300],
  }));
});
// 點通知:後台已經開著就切過去,沒有就開新的
self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(l => {
    const w = l.find(c => new URL(c.url).pathname.startsWith("/yincang"));
    return w ? w.focus() : self.clients.openWindow("/yincang.html");
  }));
});
