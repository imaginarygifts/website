import { auth, db } from "./cloudflare-api.js";
import { onAuthStateChanged } from "./cloudflare-api.js";
import { doc, getDoc } from "./cloudflare-api.js";

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    window.location.href = "/admin/login.html";
    return;
  }

  const ref = doc(db, "admins", user.uid);
  const snap = await getDoc(ref);

  if (!snap.exists()) {
    alert("Not authorized");
    await auth.signOut();
    window.location.href = "/admin/login.html";
  }
});