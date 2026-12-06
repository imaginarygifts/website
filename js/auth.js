
import { auth, signInWithEmailAndPassword } from "./cloudflare-api.js";

window.login = async function () {
  const input = document.getElementById("username").value.trim();
  const password = document.getElementById("password").value;
  const error = document.getElementById("error");

  error.innerText = "";

  try {
    if (!input || !password) {
      throw new Error("Enter username/email and password.");
    }

    // Worker supports both email and username.
    await signInWithEmailAndPassword(auth, input, password);

    // Navigate to dashboard after successful login.
    window.location.replace("/admin/dashboard.html");

  } catch (err) {
    console.error("Login error:", err);
    error.innerText = err.message || "Login failed. Please try again.";
  }
};
