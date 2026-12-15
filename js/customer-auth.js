/* ============================================================================
   CUSTOMER OTP AUTHENTICATION CLIENT MODULE
   Handles feature flag gating, session state, OTP send/verify, profile & modal
============================================================================ */

let cachedCustomer = null;
let sessionLoaded = false;
let sessionPromise = null;

let accountsEnabledCache = false;
let accountsStatusLoaded = false;
let accountsStatusPromise = null;

const authListeners = new Set();
const statusListeners = new Set();

function ensureAccountStylesheet() {
  if (typeof document === "undefined") return;
  if (document.querySelector('link[href*="customer-account.css"]')) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "/css/customer-account.css";
  document.head.appendChild(link);
}

ensureAccountStylesheet();

function applyFeatureClass(enabled) {
  if (typeof document === "undefined") return;
  document.documentElement.classList.toggle("customer-accounts-enabled", Boolean(enabled));
}

function notifyAuthListeners() {
  for (const fn of authListeners) {
    try {
      fn(cachedCustomer);
    } catch {
      // Ignore subscriber errors
    }
  }
  window.dispatchEvent(
    new CustomEvent("shopcomCustomerAuthChanged", {
      detail: { customer: cachedCustomer }
    })
  );
}

function notifyStatusListeners() {
  applyFeatureClass(accountsEnabledCache);
  for (const fn of statusListeners) {
    try {
      fn(accountsEnabledCache);
    } catch {
      // Ignore subscriber errors
    }
  }
  window.dispatchEvent(
    new CustomEvent("shopcomCustomerAccountsStatusChanged", {
      detail: { enabled: accountsEnabledCache }
    })
  );
}

export function onCustomerAuthChange(callback) {
  if (typeof callback !== "function") return () => {};
  authListeners.add(callback);
  return () => authListeners.delete(callback);
}

export function onCustomerAccountsStatusChange(callback) {
  if (typeof callback !== "function") return () => {};
  statusListeners.add(callback);
  return () => statusListeners.delete(callback);
}

export function getCachedCustomer() {
  return accountsEnabledCache ? cachedCustomer : null;
}

export function getCachedCustomerAccountsEnabled() {
  return accountsEnabledCache;
}

export async function isCustomerAccountsEnabled(forceRefresh = false) {
  if (accountsStatusLoaded && !forceRefresh) {
    applyFeatureClass(accountsEnabledCache);
    return accountsEnabledCache;
  }
  if (accountsStatusPromise && !forceRefresh) {
    return accountsStatusPromise;
  }

  accountsStatusPromise = fetch("/api/integrations/public", {
    method: "GET",
    cache: "no-store",
    headers: { Accept: "application/json" }
  })
    .then(async (res) => {
      const data = await res.json().catch(() => null);
      accountsEnabledCache = Boolean(res.ok && data?.customerAccounts === true);
      accountsStatusLoaded = true;
      notifyStatusListeners();
      return accountsEnabledCache;
    })
    .catch(() => {
      accountsEnabledCache = false;
      accountsStatusLoaded = true;
      notifyStatusListeners();
      return false;
    })
    .finally(() => {
      accountsStatusPromise = null;
    });

  return accountsStatusPromise;
}

export function formatDisplayPhone(rawPhone) {
  const digits = String(rawPhone || "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) {
    return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  }
  if (digits.length === 10) {
    return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
  }
  return digits ? `+${digits}` : "";
}

export async function getCustomerSession(forceRefresh = false) {
  const enabled = await isCustomerAccountsEnabled(forceRefresh);
  if (!enabled) {
    cachedCustomer = null;
    sessionLoaded = true;
    notifyAuthListeners();
    return null;
  }

  if (sessionLoaded && !forceRefresh) {
    return cachedCustomer;
  }
  if (sessionPromise && !forceRefresh) {
    return sessionPromise;
  }

  sessionPromise = fetch("/api/customer/me", {
    method: "GET",
    credentials: "include",
    headers: { "x-requested-with": "XMLHttpRequest" }
  })
    .then(async (res) => {
      const data = await res.json().catch(() => null);
      if (data && data.enabled === false) {
        accountsEnabledCache = false;
        accountsStatusLoaded = true;
        notifyStatusListeners();
        cachedCustomer = null;
      } else {
        cachedCustomer = res.ok && data?.authenticated && data?.customer ? data.customer : null;
      }
      sessionLoaded = true;
      notifyAuthListeners();
      return cachedCustomer;
    })
    .catch(() => {
      cachedCustomer = null;
      sessionLoaded = true;
      return null;
    })
    .finally(() => {
      sessionPromise = null;
    });

  return sessionPromise;
}

export async function refreshCustomerSession() {
  return getCustomerSession(true);
}

export async function sendCustomerOtp({ phone, name = "" }) {
  const res = await fetch("/api/customer/otp/send", {
    method: "POST",
    credentials: "include",
    headers: {
      "content-type": "application/json",
      "x-requested-with": "XMLHttpRequest"
    },
    body: JSON.stringify({
      phone: String(phone || "").trim(),
      name: String(name || "").trim()
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error || "Could not send OTP right now.");
    err.status = res.status;
    err.retryAfterSec = data?.retryAfterSec || 0;
    throw err;
  }
  return data;
}

export async function verifyCustomerOtp({ phone, otp, name = "" }) {
  const res = await fetch("/api/customer/otp/verify", {
    method: "POST",
    credentials: "include",
    headers: {
      "content-type": "application/json",
      "x-requested-with": "XMLHttpRequest"
    },
    body: JSON.stringify({
      phone: String(phone || "").trim(),
      otp: String(otp || "").replace(/\D/g, "").trim(),
      name: String(name || "").trim()
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || "OTP verification failed.");
  }

  cachedCustomer = data?.customer || null;
  sessionLoaded = true;

  if (Array.isArray(cachedCustomer?.wishlist)) {
    window.dispatchEvent(
      new CustomEvent("shopcomWishlistChanged", {
        detail: { wishlist: cachedCustomer.wishlist }
      })
    );
  }

  notifyAuthListeners();
  return cachedCustomer;
}

export async function updateCustomerProfile(payload) {
  const res = await fetch("/api/customer/profile", {
    method: "PATCH",
    credentials: "include",
    headers: {
      "content-type": "application/json",
      "x-requested-with": "XMLHttpRequest"
    },
    body: JSON.stringify(payload || {})
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || "Could not update profile.");
  }
  cachedCustomer = data?.customer || cachedCustomer;
  notifyAuthListeners();
  return cachedCustomer;
}

export async function logoutCustomer() {
  await fetch("/api/customer/logout", {
    method: "POST",
    credentials: "include",
    headers: { "x-requested-with": "XMLHttpRequest" }
  }).catch(() => {});

  cachedCustomer = null;
  sessionLoaded = true;
  window.dispatchEvent(
    new CustomEvent("shopcomWishlistChanged", {
      detail: { wishlist: [] }
    })
  );
  notifyAuthListeners();
}

/* ============================================================================
   REUSABLE SIGN IN MODAL
   Note: Only mention WhatsApp in the number input placeholder and after Send OTP
============================================================================ */

let modalOnSuccess = null;
let modalOnCancel = null;
let modalDefaultSubtitle = "Enter your mobile number to receive a 6-digit OTP and sign in.";
let resendTimerId = null;

function buildOtpModal() {
  let backdrop = document.getElementById("customerOtpModal");
  if (backdrop) return backdrop;

  backdrop = document.createElement("div");
  backdrop.id = "customerOtpModal";
  backdrop.className = "otp-modal-backdrop";
  backdrop.setAttribute("aria-hidden", "true");
  backdrop.innerHTML = `
    <div class="otp-modal-card" role="dialog" aria-modal="true" aria-labelledby="otpModalTitle">
      <button type="button" class="otp-modal-close" id="otpModalCloseBtn" aria-label="Close sign in dialog">
        <i class="fa-solid fa-xmark"></i>
      </button>

      <h2 class="otp-modal-title" id="otpModalTitle">Sign In</h2>
      <p class="otp-modal-subtitle" id="otpModalSubtitle">
        Enter your mobile number to receive a 6-digit OTP and sign in.
      </p>

      <div id="otpModalStatus" class="otp-status-banner" role="alert"></div>

      <form id="otpStepPhoneForm" novalidate>
        <div class="otp-field">
          <label for="otpCustomerName">Your Name <span>(Optional)</span></label>
          <input
            type="text"
            id="otpCustomerName"
            class="otp-input"
            placeholder="Enter your name"
            maxlength="80"
            autocomplete="name"
          >
        </div>
        <div class="otp-field">
          <label for="otpCustomerPhone">Mobile Number</label>
          <input
            type="tel"
            id="otpCustomerPhone"
            class="otp-input"
            placeholder="Enter WhatsApp number"
            maxlength="18"
            autocomplete="tel"
            required
          >
        </div>
        <button type="submit" id="otpSendBtn" class="otp-btn-primary">
          <i class="fa-solid fa-arrow-right"></i>
          <span>Send OTP</span>
        </button>
      </form>

      <form id="otpStepCodeForm" style="display:none;" novalidate>
        <div class="otp-field">
          <label for="otpCodeInput">Enter 6-Digit OTP</label>
          <input
            type="text"
            inputmode="numeric"
            pattern="[0-9]*"
            maxlength="6"
            id="otpCodeInput"
            class="otp-input otp-input-code"
            placeholder="••••••"
            autocomplete="one-time-code"
            required
          >
        </div>
        <button type="submit" id="otpVerifyBtn" class="otp-btn-primary">
          <i class="fa-solid fa-check"></i>
          <span>Verify &amp; Sign In</span>
        </button>

        <div class="otp-secondary-row">
          <button type="button" id="otpChangeNumberBtn" class="otp-link-btn">
            <i class="fa-solid fa-arrow-left"></i> Change number
          </button>
          <button type="button" id="otpResendBtn" class="otp-link-btn" disabled>
            Resend OTP
          </button>
        </div>
      </form>
    </div>
  `;

  document.body.appendChild(backdrop);

  const closeBtn = backdrop.querySelector("#otpModalCloseBtn");
  const statusEl = backdrop.querySelector("#otpModalStatus");
  const subtitleEl = backdrop.querySelector("#otpModalSubtitle");
  const phoneForm = backdrop.querySelector("#otpStepPhoneForm");
  const codeForm = backdrop.querySelector("#otpStepCodeForm");
  const nameInput = backdrop.querySelector("#otpCustomerName");
  const phoneInput = backdrop.querySelector("#otpCustomerPhone");
  const codeInput = backdrop.querySelector("#otpCodeInput");
  const sendBtn = backdrop.querySelector("#otpSendBtn");
  const verifyBtn = backdrop.querySelector("#otpVerifyBtn");
  const changeNumberBtn = backdrop.querySelector("#otpChangeNumberBtn");
  const resendBtn = backdrop.querySelector("#otpResendBtn");

  function setStatus(message, type = "error") {
    if (!message) {
      statusEl.className = "otp-status-banner";
      statusEl.textContent = "";
      return;
    }
    statusEl.className = `otp-status-banner show ${type}`;
    statusEl.textContent = message;
  }

  function startResendCooldown(seconds = 45) {
    if (resendTimerId) clearInterval(resendTimerId);
    let left = Math.max(1, Number(seconds) || 45);
    resendBtn.disabled = true;
    resendBtn.textContent = `Resend OTP in ${left}s`;
    resendTimerId = setInterval(() => {
      left -= 1;
      if (left <= 0) {
        clearInterval(resendTimerId);
        resendTimerId = null;
        resendBtn.disabled = false;
        resendBtn.textContent = "Resend OTP";
      } else {
        resendBtn.textContent = `Resend OTP in ${left}s`;
      }
    }, 1000);
  }

  function closeModal(wasVerified = false) {
    backdrop.classList.remove("open");
    backdrop.setAttribute("aria-hidden", "true");
    setStatus("");
    if (!wasVerified && typeof modalOnCancel === "function") {
      const cancelCb = modalOnCancel;
      modalOnCancel = null;
      modalOnSuccess = null;
      cancelCb();
    }
  }

  closeBtn.addEventListener("click", () => closeModal(false));
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) closeModal(false);
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && backdrop.classList.contains("open")) {
      closeModal(false);
    }
  });

  async function triggerSendOtp() {
    const phone = phoneInput.value.trim();
    const name = nameInput.value.trim();
    if (!phone) {
      setStatus("Please enter your mobile number.");
      phoneInput.focus();
      return;
    }

    setStatus("");
    sendBtn.disabled = true;
    resendBtn.disabled = true;
    const prevHtml = sendBtn.innerHTML;
    sendBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> <span>Sending OTP...</span>';

    try {
      const result = await sendCustomerOtp({ phone, name });
      phoneForm.style.display = "none";
      codeForm.style.display = "block";
      subtitleEl.textContent = `We sent a 6-digit OTP to your WhatsApp (${result.maskedPhone || phone}).`;
      setStatus("OTP sent! Check your WhatsApp messages.", "success");
      codeInput.value = "";
      codeInput.focus();
      startResendCooldown(result.resendAfterSec || 45);
    } catch (err) {
      setStatus(err?.message || "Unable to send OTP right now.");
      if (err?.retryAfterSec) {
        startResendCooldown(err.retryAfterSec);
      } else {
        resendBtn.disabled = false;
      }
    } finally {
      sendBtn.disabled = false;
      sendBtn.innerHTML = prevHtml;
    }
  }

  phoneForm.addEventListener("submit", (e) => {
    e.preventDefault();
    triggerSendOtp();
  });

  resendBtn.addEventListener("click", () => {
    triggerSendOtp();
  });

  changeNumberBtn.addEventListener("click", () => {
    codeForm.style.display = "none";
    phoneForm.style.display = "block";
    subtitleEl.textContent = modalDefaultSubtitle;
    setStatus("");
    phoneInput.focus();
  });

  codeForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const phone = phoneInput.value.trim();
    const name = nameInput.value.trim();
    const otp = codeInput.value.replace(/\D/g, "").trim();

    if (otp.length !== 6) {
      setStatus("Please enter the 6-digit OTP sent to your WhatsApp.");
      codeInput.focus();
      return;
    }

    setStatus("");
    verifyBtn.disabled = true;
    const prevHtml = verifyBtn.innerHTML;
    verifyBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> <span>Verifying...</span>';

    try {
      const customer = await verifyCustomerOtp({ phone, otp, name });
      const cb = modalOnSuccess;
      modalOnSuccess = null;
      modalOnCancel = null;
      closeModal(true);
      if (typeof cb === "function") {
        cb(customer);
      }
    } catch (err) {
      setStatus(err?.message || "Invalid OTP code.");
      codeInput.focus();
    } finally {
      verifyBtn.disabled = false;
      verifyBtn.innerHTML = prevHtml;
    }
  });

  return backdrop;
}

export function openCustomerLoginModal(options = {}) {
  ensureAccountStylesheet();
  const backdrop = buildOtpModal();
  modalOnSuccess = typeof options?.onSuccess === "function" ? options.onSuccess : null;
  modalOnCancel = typeof options?.onCancel === "function" ? options.onCancel : null;
  modalDefaultSubtitle =
    options?.subtitle || "Enter your mobile number to receive a 6-digit OTP and sign in.";

  const phoneForm = backdrop.querySelector("#otpStepPhoneForm");
  const codeForm = backdrop.querySelector("#otpStepCodeForm");
  const statusEl = backdrop.querySelector("#otpModalStatus");
  const subtitleEl = backdrop.querySelector("#otpModalSubtitle");
  const phoneInput = backdrop.querySelector("#otpCustomerPhone");

  phoneForm.style.display = "block";
  codeForm.style.display = "none";
  statusEl.className = "otp-status-banner";
  statusEl.textContent = "";
  subtitleEl.textContent = modalDefaultSubtitle;

  backdrop.classList.add("open");
  backdrop.setAttribute("aria-hidden", "false");
  setTimeout(() => phoneInput?.focus(), 60);
}

/**
 * Ensures the customer is signed in whenever the Customer Accounts feature is enabled.
 * If the feature is disabled in Admin Settings, allows guest flow immediately.
 */
export async function requireCustomerLogin(options = {}) {
  const enabled = await isCustomerAccountsEnabled();
  if (!enabled) {
    return { allowed: true, customer: null, enabled: false };
  }

  const existing = getCachedCustomer() || (await getCustomerSession());
  if (existing) {
    return { allowed: true, customer: existing, enabled: true };
  }

  return new Promise((resolve) => {
    openCustomerLoginModal({
      subtitle: options?.subtitle || "Please sign in to continue.",
      onSuccess: (customer) => resolve({ allowed: true, customer, enabled: true }),
      onCancel: () => resolve({ allowed: false, customer: null, enabled: true })
    });
  });
}

window.openCustomerLoginModal = openCustomerLoginModal;
window.requireCustomerLogin = requireCustomerLogin;
