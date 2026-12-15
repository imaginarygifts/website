import {
  auth,
  signInWithEmailAndPassword
} from "./cloudflare-api.js";

const loginForm = document.getElementById("loginForm");
const setupForm = document.getElementById("setupForm");
const authHeading = document.getElementById("authHeading");
const authSubtitle = document.getElementById("authSubtitle");
const loginBtn = document.getElementById("loginBtn");
const setupBtn = document.getElementById("setupBtn");
const setupKeyInput = document.getElementById("setupKeyInput");
const errorEl = document.getElementById("error");

let requiresSetupKey = false;
let isSubmitting = false;

function setFeedback(message, isSuccess = false) {
  if (!errorEl) return;
  errorEl.textContent = message || "";
  errorEl.classList.toggle("success", Boolean(isSuccess));
}

function showSetupMode(needsKey) {
  requiresSetupKey = Boolean(needsKey);
  loginForm?.classList.add("hidden");
  setupForm?.classList.remove("hidden");
  if (setupKeyInput) {
    setupKeyInput.classList.toggle("hidden", !requiresSetupKey);
    setupKeyInput.required = requiresSetupKey;
  }
  if (authHeading) authHeading.textContent = "Create Admin Account";
  if (authSubtitle) {
    authSubtitle.textContent =
      "No administrator exists yet. Set up your first admin account to access the dashboard.";
  }
}

function showLoginMode() {
  setupForm?.classList.add("hidden");
  loginForm?.classList.remove("hidden");
  if (authHeading) authHeading.textContent = "Admin Login";
  if (authSubtitle) {
    authSubtitle.textContent = "Sign in with your administrator email or username.";
  }
}

window.login = async function () {
  if (isSubmitting) return;

  const usernameInput = document.getElementById("username");
  const passwordInput = document.getElementById("password");

  const input = String(usernameInput?.value || "").trim();
  const password = String(passwordInput?.value || "");

  setFeedback("");

  if (!input || !password) {
    setFeedback("Enter your email or username and password.");
    return;
  }

  isSubmitting = true;
  if (loginBtn) {
    loginBtn.disabled = true;
    loginBtn.textContent = "Signing in...";
  }

  try {
    const result = await signInWithEmailAndPassword(auth, input, password);

    if (!result?.user) {
      setFeedback("Invalid email/username or password.");
      return;
    }

    window.location.replace("/admin/dashboard.html");
  } catch (err) {
    // Handle expected credential rejections cleanly inline without emitting console.error noise
    const status = Number(err?.status || 0);
    if (status === 401 || status === 400) {
      setFeedback("Invalid email/username or password. Please check your credentials and try again.");
    } else {
      setFeedback(err?.message || "Unable to sign in right now. Please try again.");
    }
  } finally {
    isSubmitting = false;
    if (loginBtn) {
      loginBtn.disabled = false;
      loginBtn.textContent = "Login";
    }
  }
};

loginForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  window.login();
});

setupForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (isSubmitting) return;

  const email = String(document.getElementById("setupEmail")?.value || "").trim();
  const username = String(document.getElementById("setupUsername")?.value || "").trim();
  const password = String(document.getElementById("setupPassword")?.value || "");
  const setupKey = String(setupKeyInput?.value || "").trim();

  setFeedback("");

  if (!email || !username || !password) {
    setFeedback("Please fill in email, username, and password.");
    return;
  }
  if (password.length < 6) {
    setFeedback("Password must be at least 6 characters.");
    return;
  }
  if (requiresSetupKey && !setupKey) {
    setFeedback("Please enter the configured setup key.");
    return;
  }

  isSubmitting = true;
  if (setupBtn) {
    setupBtn.disabled = true;
    setupBtn.textContent = "Creating account...";
  }

  try {
    const headers = {
      "content-type": "application/json",
      "x-requested-with": "XMLHttpRequest"
    };
    if (setupKey) {
      headers["x-setup-key"] = setupKey;
    }

    const res = await fetch("/api/setup", {
      method: "POST",
      credentials: "same-origin",
      headers,
      body: JSON.stringify({ email, username, password })
    });
    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      setFeedback(data?.error || "Could not create admin account.");
      return;
    }

    setFeedback("Admin account created! Signing you in...", true);
    const loginResult = await signInWithEmailAndPassword(auth, email, password);
    if (loginResult?.user) {
      window.location.replace("/admin/dashboard.html");
      return;
    }

    showLoginMode();
  } catch (err) {
    setFeedback(err?.message || "Unable to complete setup. Please try again.");
  } finally {
    isSubmitting = false;
    if (setupBtn) {
      setupBtn.disabled = false;
      setupBtn.textContent = "Create Admin Account";
    }
  }
});

// Check if this is a fresh store with no admin account yet
(async () => {
  try {
    const res = await fetch("/api/auth/setup-status", {
      method: "GET",
      credentials: "same-origin",
      headers: { Accept: "application/json" }
    });
    if (!res.ok) return;
    const data = await res.json().catch(() => null);
    if (data && data.hasAdmin === false) {
      showSetupMode(Boolean(data.requiresSetupKey));
    }
  } catch {
    // Stay on standard login form if status endpoint is unavailable
  }
})();
