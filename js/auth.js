
import {
  auth,
  signInWithEmailAndPassword
} from "./cloudflare-api.js";

window.login = async function () {

  const usernameInput = document.getElementById("username");
  const passwordInput = document.getElementById("password");
  const error = document.getElementById("error");

  const input = usernameInput?.value.trim();
  const password = passwordInput?.value;

  if (error) error.innerText = "";

  try {

    if (!input || !password) {
      throw new Error("Enter username/email and password.");
    }

    // Cloudflare Worker accepts email OR username.
    const result = await signInWithEmailAndPassword(
      auth,
      input,
      password
    );

    if (!result?.user) {
      throw new Error("Authentication failed.");
    }

    console.log("Admin login successful:", result.user);

    // Navigate to dashboard.
    window.location.replace("/admin/dashboard.html");

  } catch (err) {

    console.error("Login error:", err);

    if (error) {
      error.innerText =
        err.message || "Login failed. Please try again.";
    }

  }

};
