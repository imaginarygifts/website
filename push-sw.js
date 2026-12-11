self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

function sanitizeNotificationUrl(rawUrl) {
  const value = String(rawUrl || "/").trim();
  if (!value) return "/";
  if (value.startsWith("/") && !value.startsWith("//")) {
    return value;
  }
  try {
    const parsed = new URL(value, self.location.origin);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.href;
    }
  } catch {}
  return "/";
}

self.addEventListener("push", (event) => {
  let payload = {
    title: "Imaginary Gifts",
    body: "You have a new update."
  };

  try {
    if (event.data) {
      const parsed = event.data.json();
      if (parsed && typeof parsed === "object") {
        payload = parsed;
      }
    }
  } catch {
    const text = event.data?.text?.();
    if (text) {
      payload.body = text;
    }
  }

  const title = String(payload.title || "Imaginary Gifts").slice(0, 120);
  const options = {
    body: String(payload.body || payload.message || "").slice(0, 400),
    icon: payload.icon || "/favicon.ico",
    badge: payload.badge || "/favicon.ico",
    data: {
      url: sanitizeNotificationUrl(payload.url || payload.data?.url || "/")
    }
  };

  if (payload.image) {
    options.image = payload.image;
  }

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = sanitizeNotificationUrl(event.notification.data?.url || "/");

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      const resolvedTarget = new URL(targetUrl, self.location.origin).href;
      for (const client of clientList) {
        if (client.url === resolvedTarget && "focus" in client) {
          return client.focus();
        }
      }
      for (const client of clientList) {
        if ("navigate" in client && "focus" in client) {
          return client.navigate(resolvedTarget).then(() => client.focus()).catch(() => self.clients.openWindow(resolvedTarget));
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(resolvedTarget);
      }
      return null;
    })
  );
});
