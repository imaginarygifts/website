self.addEventListener("push", event => {
  const payload = event.data?.json?.() || { title: "Update", body: "You have a new notification." };
  event.waitUntil(self.registration.showNotification(payload.title || "Update", { body: payload.body || "", data: payload.data || {} }));
});
self.addEventListener("notificationclick", event => { event.notification.close(); event.waitUntil(clients.openWindow(event.notification.data?.url || "/")); });
