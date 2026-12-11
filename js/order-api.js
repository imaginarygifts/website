export async function createStoreOrder(orderData) {
  let visitorId = "";
  try {
    visitorId =
      (typeof window.__getVisitorId === "function" && window.__getVisitorId()) ||
      localStorage.getItem("ig_visitor_id") ||
      "";
  } catch {}

  const payload = visitorId && !orderData?.visitorId
    ? { ...orderData, visitorId }
    : orderData;

  const response = await fetch("/api/orders/create", {
    method: "POST",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });

  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      result.error || "Unable to create your order."
    );
  }

  if (
    !result.success ||
    !result.id ||
    !result.orderNumber
  ) {
    throw new Error("Invalid response from order server.");
  }

  return result;
}