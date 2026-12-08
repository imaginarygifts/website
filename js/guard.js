import { auth, onAuthStateChanged, signOut } from "./cloudflare-api.js";

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    window.location.href = "/admin/login.html";
    return;
  }

  const hasAdminAccess = Boolean(user.id || user.uid || user.role);

  if (!hasAdminAccess) {
    try {
      await signOut();
    } catch {
      // Ignore logout failure during redirect
    }
    window.location.href = "/admin/login.html";
  }
});