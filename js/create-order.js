import { db } from "./cloudflare-api.js";
import {
  addDoc,
  collection,
  serverTimestamp
} from "./cloudflare-api.js";

window.createAdminOrder = async function () {
  const order = {
    orderNumber: "SF-" + Date.now(),
    source: "admin",
    createdBy: "admin",
    createdAt: serverTimestamp(),
    status: "pending",

    customer: {
      name: custName.value,
      phone: custPhone.value,
      address: custAddress.value,
      pincode: custPincode.value
    },

    payment: {
      method: paymentMode.value,
      status: paymentMode.value === "offline" ? "paid" : "pending"
    },

    timeline: {
      pending: serverTimestamp()
    }
  };

  await addDoc(collection(db, "orders"), order);
  alert("Admin order created");
};