import {
  db,
  collection,
  doc,
  getDocs,
  deleteDoc,
  sendAdminNotification
} from "./cloudflare-api.js";

const kpiBox = document.getElementById("notifKpis");
const noticeBox = document.getElementById("notifNotice");
const form = document.getElementById("notificationForm");
const audienceSelect = document.getElementById("notifAudience");
const audienceReachHint = document.getElementById("audienceReachHint");
const selectedRecipientsGroup = document.getElementById("selectedRecipientsGroup");
const selectedRecipientsText = document.getElementById("selectedRecipientsText");
const titleInput = document.getElementById("notifTitle");
const messageInput = document.getElementById("notifMessage");
const urlInput = document.getElementById("notifUrl");
const imageInput = document.getElementById("notifImage");
const sendBtn = document.getElementById("sendNotifBtn");
const prefillCartBtn = document.getElementById("prefillCartTemplateBtn");
const historyBody = document.getElementById("notifHistoryBody");
const refreshBtn = document.getElementById("refreshNotifsBtn");

const previewTitle = document.getElementById("previewTitle");
const previewMsg = document.getElementById("previewMsg");
const previewUrl = document.getElementById("previewUrl");
const previewImg = document.getElementById("previewImg");

let sessions = [];
let campaigns = [];
let selectedVisitors = [];

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function showNotice(message, type = "warn") {
  if (!noticeBox) return;
  if (!message) {
    noticeBox.classList.add("hidden");
    noticeBox.classList.remove("success", "error");
    noticeBox.textContent = "";
    return;
  }
  noticeBox.textContent = message;
  noticeBox.classList.remove("hidden", "success", "error");
  if (type === "success") noticeBox.classList.add("success");
  if (type === "error") noticeBox.classList.add("error");
}

function audienceLabel(aud) {
  switch (aud) {
    case "abandoned_cart":
      return "Abandoned Cart";
    case "buyers":
      return "Buyers";
    case "engaged_5m":
      return "5+ Min Visitors";
    case "selected":
      return "Selected Customers";
    default:
      return "All Subscribers";
  }
}

function sessionMatchesAudience(session, audience, targetVisitors) {
  if (!(session.pushEnabled || session.pushPermission === "granted")) {
    return false;
  }
  switch (audience) {
    case "abandoned_cart":
      return Boolean(session.abandonedCart) || (Array.isArray(session.cartItems) && session.cartItems.length > 0 && Number(session.ordersCount || 0) === 0);
    case "buyers":
      return Number(session.ordersCount || 0) > 0;
    case "engaged_5m":
      return Number(session.totalTimeSec || 0) >= 300;
    case "selected":
      return targetVisitors.includes(session.id);
    default:
      return true;
  }
}

function toMs(val) {
  if (!val) return 0;
  if (typeof val === "number") return val < 1000000000000 ? val * 1000 : val;
  const parsed = Date.parse(String(val));
  return Number.isNaN(parsed) ? 0 : parsed;
}

function formatSentTime(val) {
  const ms = toMs(val);
  if (!ms) return "—";
  return new Date(ms).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function updatePreview() {
  if (previewTitle) {
    previewTitle.textContent = titleInput?.value?.trim() || "Your notification title";
  }
  if (previewMsg) {
    previewMsg.textContent =
      messageInput?.value?.trim() || "Your notification message will appear here in real time.";
  }
  if (previewUrl) {
    previewUrl.textContent = urlInput?.value?.trim() || "/shop.html";
  }
  if (previewImg) {
    const imgUrl = String(imageInput?.value || "").trim();
    const isSafe =
      (imgUrl.startsWith("/") && !imgUrl.startsWith("//")) ||
      /^https?:\/\//i.test(imgUrl);
    if (imgUrl && isSafe) {
      previewImg.src = imgUrl;
      previewImg.style.display = "block";
    } else {
      previewImg.style.display = "none";
      previewImg.removeAttribute("src");
    }
  }
}

function updateAudienceUi() {
  const aud = audienceSelect?.value || "all";
  if (selectedRecipientsGroup) {
    selectedRecipientsGroup.style.display = aud === "selected" ? "flex" : "none";
  }
  if (selectedRecipientsText) {
    selectedRecipientsText.textContent = selectedVisitors.length
      ? `${selectedVisitors.length} customer(s) selected: ${selectedVisitors.slice(0, 4).join(", ")}${selectedVisitors.length > 4 ? "..." : ""}`
      : "No customers selected yet. Pick customers from the Customers page.";
  }

  const eligibleCount = sessions.filter((s) =>
    sessionMatchesAudience(s, aud, selectedVisitors)
  ).length;

  if (audienceReachHint) {
    audienceReachHint.textContent = `Currently matches ${eligibleCount} push-enabled subscriber${eligibleCount === 1 ? "" : "s"} in "${audienceLabel(aud)}".`;
  }
}

async function loadNotificationData() {
  let missingWorkerCollection = false;

  const [sessionsSnap, notifsSnap] = await Promise.all([
    getDocs(collection(db, "customerSessions")).catch(() => {
      missingWorkerCollection = true;
      return { docs: [] };
    }),
    getDocs(collection(db, "notifications")).catch(() => {
      missingWorkerCollection = true;
      return { docs: [] };
    })
  ]);

  if (missingWorkerCollection) {
    showNotice(
      "Push notification collections are not yet live on your deployed Cloudflare Worker. Redeploy src/worker.js to Cloudflare to activate live subscriber tracking and sending."
    );
  }

  sessions = (sessionsSnap.docs || []).map((d) => ({ id: d.id, ...(d.data() || {}) }));
  campaigns = (notifsSnap.docs || [])
    .map((d) => ({ id: d.id, ...(d.data() || {}) }))
    .sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));

  renderKpis();
  updateAudienceUi();
  renderHistory();
}

function renderKpis() {
  if (!kpiBox) return;
  const allPush = sessions.filter((s) => sessionMatchesAudience(s, "all", [])).length;
  const cartPush = sessions.filter((s) => sessionMatchesAudience(s, "abandoned_cart", [])).length;
  const engagedPush = sessions.filter((s) => sessionMatchesAudience(s, "engaged_5m", [])).length;

  kpiBox.innerHTML = `
    <div class="kpi-card">
      <span class="kpi-label">Web Subscribers</span>
      <span class="kpi-value emerald">${allPush}</span>
      <span class="kpi-meta">Clicked Allow on storefront</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">Abandoned Cart Reach</span>
      <span class="kpi-value amber">${cartPush}</span>
      <span class="kpi-meta">Subscribed shoppers with cart items</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">5+ Min Visitors Reach</span>
      <span class="kpi-value sky">${engagedPush}</span>
      <span class="kpi-meta">High-intent subscribed visitors</span>
    </div>
    <div class="kpi-card">
      <span class="kpi-label">Campaigns Sent</span>
      <span class="kpi-value">${campaigns.length}</span>
      <span class="kpi-meta">Active web notification history</span>
    </div>
  `;
}

function renderHistory() {
  if (!historyBody) return;
  if (!campaigns.length) {
    historyBody.innerHTML = `<tr><td colspan="4" class="empty-state">No notifications sent yet.</td></tr>`;
    return;
  }

  historyBody.innerHTML = campaigns
    .map((c) => {
      const reach = Number(c.targetedSubscribers || 0) || 0;
      const targets = Array.isArray(c.targetVisitorIds)
        ? c.targetVisitorIds
        : Array.isArray(c.targetVisitors)
          ? c.targetVisitors
          : [];
      const targetNote =
        c.audience === "selected" && targets.length
          ? `Selected (${targets.length})`
          : audienceLabel(c.audience);

      return `
        <tr>
          <td>
            <div class="entity-info">
              <span class="entity-name">${escapeHtml(c.title || "Notification")}</span>
              <span class="entity-meta">${escapeHtml(c.message || "")}</span>
              <span class="entity-meta mono">${escapeHtml(formatSentTime(c.createdAt))} · ${escapeHtml(c.url || "/")}</span>
            </div>
          </td>
          <td>${escapeHtml(targetNote)}</td>
          <td class="num-col">${reach}</td>
          <td class="num-col">
            <button type="button" class="btn btn-sm btn-danger delete-notif-btn" data-id="${escapeHtml(c.id)}">Delete</button>
          </td>
        </tr>
      `;
    })
    .join("");

  historyBody.querySelectorAll(".delete-notif-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.id;
      if (!id) return;
      if (btn.dataset.confirm !== "yes") {
        btn.dataset.confirm = "yes";
        btn.textContent = "Confirm?";
        setTimeout(() => {
          if (btn.isConnected && btn.dataset.confirm === "yes") {
            btn.dataset.confirm = "";
            btn.textContent = "Delete";
          }
        }, 3500);
        return;
      }
      btn.disabled = true;
      btn.textContent = "Deleting...";
      try {
        await deleteDoc(doc(db, "notifications", id));
        showNotice("Notification removed from campaign history.", "success");
        await loadNotificationData();
      } catch (err) {
        showNotice(err?.message || "Failed to delete notification.", "error");
        btn.disabled = false;
        btn.textContent = "Delete";
      }
    });
  });
}

if (form) {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    showNotice("");

    const audience = audienceSelect?.value || "all";
    const title = String(titleInput?.value || "").trim();
    const message = String(messageInput?.value || "").trim();
    const url = String(urlInput?.value || "/").trim() || "/";
    const imageUrl = String(imageInput?.value || "").trim();

    if (!title || !message) {
      showNotice("Please enter both a notification title and message.", "error");
      return;
    }

    if (audience === "selected" && !selectedVisitors.length) {
      showNotice("Please select at least one customer from the Customers page first.", "error");
      return;
    }

    sendBtn.disabled = true;
    sendBtn.textContent = "Sending...";

    try {
      const res = await sendAdminNotification({
        title,
        message,
        url,
        imageUrl,
        audience,
        targetVisitorIds: audience === "selected" ? selectedVisitors : []
      });

      const reach = Number(
        res?.campaign?.targetedSubscribers ?? res?.notification?.targetedSubscribers ?? 0
      );
      showNotice(
        `Notification published to "${audienceLabel(audience)}" (${reach} matching push subscriber${reach === 1 ? "" : "s"}). Subscribed visitors will receive it immediately.`,
        "success"
      );

      titleInput.value = "";
      messageInput.value = "";
      imageInput.value = "";
      updatePreview();
      await loadNotificationData();
    } catch (err) {
      if (err?.status === 404) {
        showNotice(
          "Your live Cloudflare Worker doesn't have /api/admin/notifications/send yet. Sync & redeploy src/worker.js to Cloudflare and try again.",
          "error"
        );
      } else {
        showNotice(err?.message || "Could not send notification.", "error");
      }
    } finally {
      sendBtn.disabled = false;
      sendBtn.textContent = "Send Notification Now";
    }
  });
}

document.querySelectorAll(".url-preset-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (urlInput) {
      urlInput.value = btn.dataset.url || "/";
      updatePreview();
    }
  });
});

if (prefillCartBtn) {
  prefillCartBtn.addEventListener("click", () => {
    if (audienceSelect) audienceSelect.value = "abandoned_cart";
    if (titleInput) titleInput.value = "Still thinking about your custom gift?";
    if (messageInput) {
      messageInput.value =
        "The items in your cart are ready for personalization. Complete your order now!";
    }
    if (urlInput) urlInput.value = "/cart.html";
    updateAudienceUi();
    updatePreview();
  });
}

[titleInput, messageInput, urlInput, imageInput].forEach((el) => {
  if (el) el.addEventListener("input", updatePreview);
});

if (audienceSelect) {
  audienceSelect.addEventListener("change", updateAudienceUi);
}

if (refreshBtn) {
  refreshBtn.addEventListener("click", () => {
    loadNotificationData().catch((err) => console.error(err));
  });
}

document.addEventListener("DOMContentLoaded", () => {
  const params = new URLSearchParams(window.location.search);
  const urlAudience = params.get("audience");
  const urlVisitors = params.get("visitors");

  if (urlVisitors) {
    selectedVisitors = urlVisitors
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  } else {
    try {
      const saved = JSON.parse(sessionStorage.getItem("ig_notif_selected_visitors") || "[]");
      if (Array.isArray(saved)) selectedVisitors = saved.filter(Boolean);
    } catch {}
  }

  if (
    urlAudience &&
    ["all", "abandoned_cart", "buyers", "engaged_5m", "selected"].includes(urlAudience)
  ) {
    if (audienceSelect) audienceSelect.value = urlAudience;
  }

  updatePreview();
  updateAudienceUi();
  loadNotificationData().catch((err) => console.error("Notifications load error:", err));
});
