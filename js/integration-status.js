/*==================================================
    PUBLIC INTEGRATION STATUS CACHE
    Zero-dependency module so storefront widgets & settings
    never trigger circular ES module TDZ errors.
==================================================*/

const DEFAULT_INTEGRATION_STATUS = {
    shiprocket: false,
    razorpay: false,
    gemini: false,
    geminiStorefrontChat: false,
    geminiAdmin: false,
    whatsapp: false
};

let integrationStatusCache = null;
let integrationStatusPromise = null;

export async function getIntegrationStatus({ force = false } = {}) {
    if (!force && integrationStatusCache) {
        return integrationStatusCache;
    }

    if (!force && integrationStatusPromise) {
        return integrationStatusPromise;
    }

    integrationStatusPromise = fetch("/api/integrations/public", {
        method: "GET",
        cache: "no-store",
        headers: { "Accept": "application/json" }
    })
        .then(async (resp) => {
            if (!resp.ok) return { ...DEFAULT_INTEGRATION_STATUS };
            const data = await resp.json().catch(() => null);
            if (!data || typeof data !== "object") {
                return { ...DEFAULT_INTEGRATION_STATUS };
            }
            return {
                shiprocket: Boolean(data.shiprocket),
                razorpay: Boolean(data.razorpay),
                gemini: Boolean(data.gemini),
                geminiStorefrontChat: Boolean(data.geminiStorefrontChat),
                geminiAdmin: Boolean(data.geminiAdmin),
                whatsapp: Boolean(data.whatsapp)
            };
        })
        .catch(() => ({ ...DEFAULT_INTEGRATION_STATUS }))
        .then((resolved) => {
            integrationStatusCache = resolved;
            integrationStatusPromise = null;
            return resolved;
        });

    return integrationStatusPromise;
}

export { DEFAULT_INTEGRATION_STATUS };
