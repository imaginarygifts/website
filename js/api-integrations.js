import { auth, onAuthStateChanged } from "./cloudflare-api.js";

const PROVIDER_LABELS = {
  razorpay: "Razorpay Payments",
  gemini: "Google Gemini AI",
  shiprocket: "Shiprocket Shipping",
  firebase: "Firebase Messaging (FCM)",
  whatsapp: "WhatsApp Business API"
};

const EYE_OPEN_SVG = `<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`;
const EYE_OFF_SVG = `<svg viewBox="0 0 24 24" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`;

let currentAdmin = null;
let integrationsState = {};
let pendingReauthAction = null; // { mode: 'save' | 'remove', provider: string, payload?: object }
let isSubmittingReauth = false;

const globalNotice = document.getElementById("globalNotice");
const kpiActiveApis = document.getElementById("kpiActiveApis");
const kpiPausedApis = document.getElementById("kpiPausedApis");

const reauthModal = document.getElementById("reauthModal");
const reauthModalTitle = document.getElementById("reauthModalTitle");
const reauthModalSubtitle = document.getElementById("reauthModalSubtitle");
const reauthSignedInLabel = document.getElementById("reauthSignedInLabel");
const reauthForm = document.getElementById("reauthForm");
const reauthAdminIdInput = document.getElementById("reauthAdminId");
const reauthAdminPasswordInput = document.getElementById("reauthAdminPassword");
const reauthModalError = document.getElementById("reauthModalError");
const reauthCancelBtn = document.getElementById("reauthCancelBtn");
const reauthConfirmBtn = document.getElementById("reauthConfirmBtn");

function showGlobalNotice(text, type = "info") {
  if (!globalNotice) return;
  if (!text) {
    globalNotice.className = "suite-notice hidden";
    globalNotice.textContent = "";
    return;
  }
  globalNotice.textContent = text;
  globalNotice.className = `suite-notice ${type}`;
}

function showCardFeedback(provider, text, type = "info") {
  const el = document.getElementById(`msg-${provider}`);
  if (!el) return;
  el.textContent = text || "";
  el.className = text ? `card-feedback ${type}` : "card-feedback";
}

function setHint(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text || "";
}

function formatUpdated(iso) {
  if (!iso) return "Not saved yet";
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "Saved";
  return `Updated ${new Date(ts).toLocaleString([], {
    dateStyle: "medium",
    timeStyle: "short"
  })}`;
}

function updateProviderStatusUi(provider, cfg) {
  const badge = document.getElementById(`status-${provider}`);
  const updatedEl = document.getElementById(`updated-${provider}`);
  const removeBtn = document.querySelector(`[data-remove-provider="${provider}"]`);

  const configured = Boolean(cfg?.configured);
  const enabled = Boolean(cfg?.enabled);

  if (badge) {
    badge.classList.remove("is-connected", "is-paused");
    if (configured && enabled) {
      badge.textContent = "Connected";
      badge.classList.add("is-connected");
    } else if (configured && !enabled) {
      badge.textContent = "Configured (Paused)";
      badge.classList.add("is-paused");
    } else {
      badge.textContent = "Not Connected";
    }
  }

  if (updatedEl) {
    updatedEl.textContent = formatUpdated(cfg?.updatedAt);
  }

  if (removeBtn) {
    removeBtn.classList.toggle("hidden", !configured && !cfg?.updatedAt);
  }
}

function updateKpiSummary() {
  const list = Object.values(integrationsState);
  const activeCount = list.filter((item) => item?.configured && item?.enabled).length;
  const pausedCount = list.filter((item) => item?.configured && !item?.enabled).length;
  if (kpiActiveApis) kpiActiveApis.textContent = String(activeCount);
  if (kpiPausedApis) kpiPausedApis.textContent = String(pausedCount);
}

function applyIntegrationData(provider, cfg) {
  if (!cfg || !(provider in PROVIDER_LABELS)) return;
  integrationsState[provider] = cfg;
  updateProviderStatusUi(provider, cfg);

  if (provider === "razorpay") {
    document.getElementById("rzpEnabled").checked = cfg.enabled !== false;
    document.getElementById("rzpKeyId").value = cfg.keyId || "";
  } else if (provider === "gemini") {
    document.getElementById("geminiEnabled").checked = cfg.enabled !== false;
    document.getElementById("geminiApiKey").value = "";
    const keyHint = cfg.hasApiKey
      ? `Saved (${cfg.apiKeyMask || "••••"})`
      : cfg.hasEnvKey
        ? "Using Server Secret"
        : "";
    setHint("hint-geminiApiKey", keyHint);
  } else if (provider === "shiprocket") {
    document.getElementById("srEnabled").checked = Boolean(cfg.enabled);
    document.getElementById("srEmail").value = cfg.email || "";
    document.getElementById("srPassword").value = "";
    setHint("hint-srPassword", cfg.hasPassword ? "Saved" : "");
  } else if (provider === "firebase") {
    document.getElementById("fbEnabled").checked = Boolean(cfg.enabled);
    document.getElementById("fbProjectId").value = cfg.projectId || "";
    document.getElementById("fbSenderId").value = cfg.messagingSenderId || "";
    document.getElementById("fbVapidKey").value = cfg.vapidKey || "";
    document.getElementById("fbPrivateKey").value = "";
    setHint("hint-fbPrivateKey", cfg.hasPrivateKey ? "Saved (Server Only)" : "");
  } else if (provider === "whatsapp") {
    document.getElementById("waEnabled").checked = Boolean(cfg.enabled);
    document.getElementById("waPhoneNumberId").value = cfg.phoneNumberId || "";
    document.getElementById("waAccessToken").value = "";
    setHint("hint-waAccessToken", cfg.hasAccessToken ? `Saved (${cfg.accessTokenMask || "••••"})` : "");
  }

  updateKpiSummary();
}

function collectProviderPayload(provider) {
  if (provider === "razorpay") {
    return {
      enabled: document.getElementById("rzpEnabled").checked,
      keyId: document.getElementById("rzpKeyId").value.trim()
    };
  }
  if (provider === "gemini") {
    return {
      enabled: document.getElementById("geminiEnabled").checked,
      apiKey: document.getElementById("geminiApiKey").value.trim()
    };
  }
  if (provider === "shiprocket") {
    return {
      enabled: document.getElementById("srEnabled").checked,
      email: document.getElementById("srEmail").value.trim(),
      password: document.getElementById("srPassword").value
    };
  }
  if (provider === "firebase") {
    return {
      enabled: document.getElementById("fbEnabled").checked,
      projectId: document.getElementById("fbProjectId").value.trim(),
      messagingSenderId: document.getElementById("fbSenderId").value.trim(),
      vapidKey: document.getElementById("fbVapidKey").value.trim(),
      privateKey: document.getElementById("fbPrivateKey").value.trim()
    };
  }
  if (provider === "whatsapp") {
    return {
      enabled: document.getElementById("waEnabled").checked,
      phoneNumberId: document.getElementById("waPhoneNumberId").value.trim(),
      accessToken: document.getElementById("waAccessToken").value.trim()
    };
  }
  return {};
}

function validateProviderPayload(provider, payload) {
  const saved = integrationsState[provider] || {};

  if (provider === "razorpay") {
    if (!payload.keyId) {
      return "Razorpay Key ID is required.";
    }
    if (!/^rzp_(live|test)_[A-Za-z0-9]+$/.test(payload.keyId)) {
      return "Razorpay Key ID must start with rzp_live_ or rzp_test_.";
    }
  } else if (provider === "gemini") {
    if (!payload.apiKey && !saved.hasApiKey && !saved.hasEnvKey) {
      return "Gemini API Key is required.";
    }
  } else if (provider === "shiprocket") {
    if (!payload.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)) {
      return "Valid Shiprocket API User Email is required.";
    }
    if (!payload.password && !saved.hasPassword) {
      return "Shiprocket API Password is required.";
    }
  } else if (provider === "firebase") {
    if (!payload.projectId) {
      return "Firebase Project ID is required.";
    }
    if (!payload.messagingSenderId) {
      return "Messaging Sender ID is required.";
    }
    if (!payload.vapidKey) {
      return "Web Push VAPID Public Key is required.";
    }
    if (!payload.privateKey && !saved.hasPrivateKey) {
      return "Service Account Private Key / FCM Server Key is required.";
    }
  } else if (provider === "whatsapp") {
    if (!payload.phoneNumberId || !/^\d{5,30}$/.test(payload.phoneNumberId)) {
      return "Valid numeric WhatsApp Phone Number ID is required.";
    }
    if (!payload.accessToken && !saved.hasAccessToken) {
      return "WhatsApp Permanent Access Token is required.";
    }
  }

  return "";
}

async function loadAllIntegrations() {
  try {
    const resp = await fetch("/api/integrations", {
      method: "GET",
      credentials: "same-origin",
      headers: { "X-Requested-With": "XMLHttpRequest" }
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.integrations) {
      throw new Error(data?.error || "Failed to load API integrations.");
    }

    if (data.admin) {
      currentAdmin = { ...currentAdmin, ...data.admin };
    }

    Object.entries(data.integrations).forEach(([provider, cfg]) => {
      applyIntegrationData(provider, cfg);
    });

    const envNote = document.getElementById("geminiEnvNote");
    if (envNote && data.envInfo?.hasEnvGeminiKey) {
      envNote.textContent =
        "Server GEMINI_API_KEY secret is active. Saving a custom key here overrides it while enabled.";
    }
  } catch (err) {
    showGlobalNotice(err?.message || "Could not load API integrations.", "error");
  }
}

async function handleTestProvider(provider, triggerBtn) {
  const payload = collectProviderPayload(provider);
  const validationError = validateProviderPayload(provider, payload);
  if (validationError) {
    showCardFeedback(provider, validationError, "error");
    return;
  }

  const originalLabel = triggerBtn.textContent;
  triggerBtn.disabled = true;
  triggerBtn.textContent = "Testing...";
  showCardFeedback(provider, `Testing ${PROVIDER_LABELS[provider] || provider}...`, "info");

  try {
    const resp = await fetch(`/api/integrations/${encodeURIComponent(provider)}/test`, {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest"
      },
      body: JSON.stringify(payload)
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      throw new Error(data?.error || "Connection test failed.");
    }
    showCardFeedback(provider, data.message || "Connection verified!", "success");
  } catch (err) {
    showCardFeedback(provider, err?.message || "Connection test failed.", "error");
  } finally {
    triggerBtn.disabled = false;
    triggerBtn.textContent = originalLabel;
  }
}

function openReauthModal(mode, provider) {
  const label = PROVIDER_LABELS[provider] || provider;
  let payload = {};
  if (mode === "save") {
    payload = collectProviderPayload(provider);
    const validationError = validateProviderPayload(provider, payload);
    if (validationError) {
      showCardFeedback(provider, validationError, "error");
      return;
    }
  }

  showCardFeedback(provider, "", "info");
  pendingReauthAction = {
    mode,
    provider,
    payload
  };

  if (reauthModalTitle) {
    reauthModalTitle.textContent =
      mode === "remove" ? `Disconnect ${label}` : `Confirm Adding / Saving ${label}`;
  }
  if (reauthModalSubtitle) {
    reauthModalSubtitle.textContent =
      mode === "remove"
        ? `Re-enter your Admin ID and Password to permanently remove saved ${label} credentials.`
        : `Re-enter your Admin ID and Password to securely save ${label} API credentials.`;
  }
  if (reauthSignedInLabel) {
    reauthSignedInLabel.textContent =
      currentAdmin?.email || currentAdmin?.username || "Administrator";
  }
  if (reauthConfirmBtn) {
    reauthConfirmBtn.textContent =
      mode === "remove" ? "Verify & Disconnect" : "Verify & Save API";
    reauthConfirmBtn.className = mode === "remove" ? "btn btn-danger" : "btn btn-primary";
    reauthConfirmBtn.disabled = false;
  }
  if (reauthModalError) reauthModalError.textContent = "";
  if (reauthAdminIdInput) reauthAdminIdInput.value = "";
  if (reauthAdminPasswordInput) {
    reauthAdminPasswordInput.value = "";
    reauthAdminPasswordInput.type = "password";
  }

  reauthModal?.classList.remove("hidden");
  setTimeout(() => reauthAdminIdInput?.focus(), 30);
}

function closeReauthModal() {
  if (isSubmittingReauth) return;
  reauthModal?.classList.add("hidden");
  pendingReauthAction = null;
  if (reauthAdminPasswordInput) reauthAdminPasswordInput.value = "";
  if (reauthModalError) reauthModalError.textContent = "";
}

reauthForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!pendingReauthAction || isSubmittingReauth) return;

  const adminId = (reauthAdminIdInput?.value || "").trim();
  const adminPassword = reauthAdminPasswordInput?.value || "";

  if (!adminId || !adminPassword) {
    if (reauthModalError) {
      reauthModalError.textContent = "Please enter both your Admin ID and Admin Password.";
    }
    return;
  }

  const { mode, provider, payload } = pendingReauthAction;
  const label = PROVIDER_LABELS[provider] || provider;

  isSubmittingReauth = true;
  if (reauthModalError) reauthModalError.textContent = "";
  if (reauthConfirmBtn) {
    reauthConfirmBtn.disabled = true;
    reauthConfirmBtn.textContent = "Verifying...";
  }
  if (reauthCancelBtn) reauthCancelBtn.disabled = true;

  try {
    const resp = await fetch(`/api/integrations/${encodeURIComponent(provider)}`, {
      method: mode === "remove" ? "DELETE" : "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest"
      },
      body: JSON.stringify({
        ...(payload || {}),
        adminId,
        adminPassword
      })
    });

    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      if (data?.stage === "provider_verification" || resp.status === 422) {
        isSubmittingReauth = false;
        closeReauthModal();
        showCardFeedback(provider, data?.error || `${label} verification failed.`, "error");
        return;
      }
      throw new Error(data?.error || "Admin verification failed.");
    }

    if (data.integration) {
      applyIntegrationData(provider, data.integration);
    }

    isSubmittingReauth = false;
    closeReauthModal();

    const successText =
      mode === "remove"
        ? `${label} credentials removed.`
        : provider === "shiprocket" && payload?.enabled
          ? `Admin & ${label} credentials verified and saved securely.`
          : `Admin verified. ${label} settings saved securely.`;
    showCardFeedback(provider, successText, "success");
    showGlobalNotice(successText, "success");
  } catch (err) {
    if (reauthModalError) {
      reauthModalError.textContent = err?.message || "Unable to verify admin credentials.";
    }
    if (reauthAdminPasswordInput) {
      reauthAdminPasswordInput.value = "";
      reauthAdminPasswordInput.focus();
    }
  } finally {
    isSubmittingReauth = false;
    if (reauthCancelBtn) reauthCancelBtn.disabled = false;
    if (reauthConfirmBtn) {
      reauthConfirmBtn.disabled = false;
      reauthConfirmBtn.textContent =
        pendingReauthAction?.mode === "remove" ? "Verify & Disconnect" : "Verify & Save API";
    }
  }
});

reauthCancelBtn?.addEventListener("click", closeReauthModal);
reauthModal?.addEventListener("click", (event) => {
  if (event.target === reauthModal && !isSubmittingReauth) {
    closeReauthModal();
  }
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !isSubmittingReauth && !reauthModal?.classList.contains("hidden")) {
    closeReauthModal();
  }
});

// Wire secret visibility toggle buttons
document.querySelectorAll("[data-toggle-secret]").forEach((btn) => {
  btn.innerHTML = EYE_OPEN_SVG;
  btn.addEventListener("click", () => {
    const input = document.getElementById(btn.dataset.toggleSecret);
    if (!input) return;
    const nextType = input.type === "password" ? "text" : "password";
    input.type = nextType;
    btn.innerHTML = nextType === "password" ? EYE_OPEN_SVG : EYE_OFF_SVG;
  });
});

// Wire filter tabs
document.querySelectorAll(".integration-tab-btn").forEach((tab) => {
  tab.addEventListener("click", () => {
    const filter = tab.dataset.filter || "all";
    document.querySelectorAll(".integration-tab-btn").forEach((t) => {
      t.classList.toggle("active", t === tab);
    });
    document.querySelectorAll(".integration-card").forEach((card) => {
      const cat = card.dataset.category || "";
      card.classList.toggle("is-hidden", filter !== "all" && cat !== filter);
    });
  });
});

// Wire Save, Test, and Remove buttons
document.querySelectorAll("[data-save-provider]").forEach((btn) => {
  btn.addEventListener("click", () => {
    openReauthModal("save", btn.dataset.saveProvider);
  });
});

document.querySelectorAll("[data-remove-provider]").forEach((btn) => {
  btn.addEventListener("click", () => {
    openReauthModal("remove", btn.dataset.removeProvider);
  });
});

document.querySelectorAll("[data-test-provider]").forEach((btn) => {
  btn.addEventListener("click", () => {
    handleTestProvider(btn.dataset.testProvider, btn);
  });
});

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    window.location.replace("/admin/login.html");
    return;
  }
  currentAdmin = user;
  await loadAllIntegrations();
});
