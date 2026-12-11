
/*==================================================
    ADMIN SETTINGS - CLOUDFLARE VERSION
==================================================*/

import {
    auth,
    db,
    storage,
    onAuthStateChanged,
    signOut,
    changePassword,
    doc,
    collection,
    getDoc,
    getDocs,
    setDoc,
    deleteDoc,
    ref,
    uploadBytes,
    getDownloadURL
} from "./cloudflare-api.js";


/*==================================================
    DOM
==================================================*/

const form = document.getElementById("settingsForm");
const logoInput = document.getElementById("logo");
const logoPreview = document.getElementById("logoPreview");
const logoPlaceholder = document.getElementById("logoPlaceholder");
const saveButton = document.getElementById("saveSettings");
const message = document.getElementById("settingsMessage");


/*==================================================
    SETTINGS DOCUMENT
==================================================*/

const settingsRef = doc(db, "settings", "general");


/*==================================================
    ADMIN STATE
==================================================*/

let currentUser = null;
let adminVerified = false;


/*==================================================
    INITIALIZE
==================================================*/

initSettings();


async function initSettings() {

    try {

        await onAuthStateChanged(auth, async user => {

            if (!user) {

                currentUser = null;
                adminVerified = false;

                window.location.replace("/admin/login.html");
                return;

            }

            try {

                // Cloudflare Worker has already verified
                // the administrator session.

                currentUser = user;
                adminVerified = true;

                loadCurrentAdminAccount();

                await Promise.all([
                    loadSettings(),
                    refreshDangerProductCount()
                ]);

            } catch (error) {

                console.error("Settings initialization error:", error);

                showMessage(
                    "Unable to initialize settings: " + error.message,
                    "error"
                );

            }

        });

    } catch (error) {

        console.error("Authentication error:", error);

        showMessage(
            "Unable to verify your login session.",
            "error"
        );

        window.location.replace("/admin/login.html");

    }

}


/*==================================================
    LOAD SETTINGS
==================================================*/

async function loadSettings() {

    try {

        const snapshot = await getDoc(settingsRef);

        if (!snapshot.exists()) {

            setValue("companyName", "");
            setValue("whatsapp", "");
            setValue("email", "");
            setFrontendThemeValue("dark");

            setValue("orderButton", "whatsapp");
            setValue("razorpayKeyId", "");
            setValue("orderPrefix", "IG");

            setValue("aboutUs", "");
            setValue("contactUs", "");
            setValue("terms", "");
            setValue("privacyPolicy", "");
            setValue("refundPolicy", "");
            setValue("shippingPolicy", "");

            setValue("checkoutNote", "");
            setValue("productNote", "");
            setValue("homepageNote", "");

            return;

        }

        const settings = snapshot.data();

        setValue("companyName", settings.companyName);
        setValue("whatsapp", settings.whatsapp);
        setValue("email", settings.email);
        setFrontendThemeValue(settings.frontendTheme);

        setValue("orderButton", settings.orderButton || "whatsapp");
        setValue("razorpayKeyId", settings.razorpayKeyId || "");
        setValue("orderPrefix", settings.orderPrefix || "IG");

        setValue("aboutUs", settings.aboutUs);
        setValue("contactUs", settings.contactUs);
        setValue("terms", settings.terms);
        setValue("privacyPolicy", settings.privacyPolicy);
        setValue("refundPolicy", settings.refundPolicy);
        setValue("shippingPolicy", settings.shippingPolicy);

        setValue("checkoutNote", settings.checkoutNote || "");
        setValue("productNote", settings.productNote || "");
        setValue("homepageNote", settings.homepageNote || "");

        if (settings.logoUrl) {
            showLogo(settings.logoUrl);
        }

    } catch (error) {

        console.error("Settings loading error:", error);

        showMessage(
            "Unable to load settings: " + error.message,
            "error"
        );

    }

}


/*==================================================
    LOGO INPUT
==================================================*/

if (logoInput) {

    logoInput.addEventListener("change", handleLogoChange);

}


function handleLogoChange(event) {

    const file = event.target.files?.[0];

    if (!file) return;

    if (!file.type.startsWith("image/")) {

        showMessage("Please select a valid image file.", "error");

        logoInput.value = "";
        return;

    }

    const maxSize = 5 * 1024 * 1024;

    if (file.size > maxSize) {

        showMessage("Logo must be smaller than 5 MB.", "error");

        logoInput.value = "";
        return;

    }

    const reader = new FileReader();

    reader.onload = event => {
        showLogo(event.target.result);
    };

    reader.onerror = () => {
        showMessage("Unable to preview logo.", "error");
    };

    reader.readAsDataURL(file);

}


/*==================================================
    SHOW LOGO
==================================================*/

function showLogo(url) {

    if (!logoPreview) return;

    logoPreview.src = url;
    logoPreview.style.display = "block";

    if (logoPlaceholder) {
        logoPlaceholder.style.display = "none";
    }

}


/*==================================================
    SAVE SETTINGS
==================================================*/

if (form) {

    form.addEventListener("submit", handleSave);

}


async function handleSave(event) {

    event.preventDefault();

    if (!currentUser || !adminVerified) {

        showMessage(
            "Admin authentication is required.",
            "error"
        );

        return;

    }

    try {

        setSaving(true);

        showMessage("Saving settings...", "info");

        // Use the Cloudflare authenticated user.

        const user = auth.currentUser || currentUser;

        if (!user || !user.id) {

            throw new Error("Authentication session expired.");

        }

        /*==========================================
            EXISTING SETTINGS
        ==========================================*/

        const existingSnapshot = await getDoc(settingsRef);

        const existingSettings = existingSnapshot.exists()
            ? existingSnapshot.data()
            : {};

        /*==========================================
            EXISTING LOGO
        ==========================================*/

        let logoUrl = existingSettings.logoUrl || "";

        /*==========================================
            NEW LOGO UPLOAD
        ==========================================*/

        const logoFile = logoInput?.files?.[0];

        if (logoFile) {

            showMessage("Uploading logo...", "info");

            const extension = getFileExtension(logoFile.name);

            const fileName =
                `${user.id}_${Date.now()}.${extension}`;

            const logoRef = ref(
                storage,
                `settings/logos/${fileName}`
            );

            await uploadBytes(logoRef, logoFile);

            logoUrl = await getDownloadURL(logoRef);

        }

        /*==========================================
            ORDER BUTTON
        ==========================================*/

        let orderButton = getValue("orderButton");

        if (
            orderButton !== "whatsapp" &&
            orderButton !== "buyNow"
        ) {
            orderButton = "whatsapp";
        }

        /*==========================================
            RAZORPAY KEY
        ==========================================*/

        const razorpayKeyId = getValue("razorpayKeyId");

        /*==========================================
            ORDER PREFIX
        ==========================================*/

        let orderPrefix = getValue("orderPrefix") || "IG";

        orderPrefix = orderPrefix
            .replace(/\s+/g, "")
            .toUpperCase()
            .substring(0, 10)
            .replace(/[^A-Z0-9]/g, "");

        if (!orderPrefix) {
            orderPrefix = "IG";
        }

        /*==========================================
            FRONTEND THEME
        ==========================================*/

        const frontendTheme = getFrontendThemeValue();

        /*==========================================
            COLLECT SETTINGS
        ==========================================*/

        const settings = {

            companyName: getValue("companyName"),

            whatsapp: getValue("whatsapp"),

            email: getValue("email"),

            frontendTheme,

            orderButton,

            razorpayKeyId,

            orderPrefix,

            aboutUs: getValue("aboutUs"),

            contactUs: getValue("contactUs"),

            terms: getValue("terms"),

            privacyPolicy: getValue("privacyPolicy"),

            refundPolicy: getValue("refundPolicy"),

            shippingPolicy: getValue("shippingPolicy"),

            checkoutNote: getValue("checkoutNote"),

            productNote: getValue("productNote"),

            homepageNote: getValue("homepageNote"),

            logoUrl,

            updatedAt: new Date().toISOString(),

            updatedBy: user.id

        };

        /*==========================================
            SAVE TO CLOUDFLARE D1
        ==========================================*/

        showMessage("Saving to Cloudflare...", "info");

        await setDoc(
            settingsRef,
            settings,
            { merge: true }
        );

        try {
            localStorage.setItem("ig_frontend_theme", frontendTheme);
        } catch {}

        /*==========================================
            SUCCESS
        ==========================================*/

        showMessage(
            "Settings saved successfully.",
            "success"
        );

        if (logoUrl) {
            showLogo(logoUrl);
        }

        if (logoInput) {
            logoInput.value = "";
        }

    } catch (error) {

        console.error("SETTINGS SAVE ERROR:", error);

        showMessage(
            error?.message
                ? `Unable to save settings: ${error.message}`
                : "Unable to save settings.",
            "error"
        );

    } finally {

        setSaving(false);

    }

}


/*==================================================
    GET VALUE
==================================================*/

function getValue(id) {

    const element = document.getElementById(id);

    if (!element) return "";

    return String(element.value || "").trim();

}


/*==================================================
    SET VALUE
==================================================*/

function setValue(id, value) {

    const element = document.getElementById(id);

    if (!element) return;

    element.value = value ?? "";

}


function normalizeFrontendTheme(value) {

    return String(value || "").trim().toLowerCase() === "light"
        ? "light"
        : "dark";

}


function setFrontendThemeValue(value) {

    const theme = normalizeFrontendTheme(value);

    const radios = document.querySelectorAll('input[name="frontendTheme"]');

    radios.forEach(radio => {
        radio.checked = radio.value === theme;
    });

    try {
        localStorage.setItem("ig_frontend_theme", theme);
    } catch {}

}


function getFrontendThemeValue() {

    const checked = document.querySelector(
        'input[name="frontendTheme"]:checked'
    );

    return normalizeFrontendTheme(checked?.value);

}


/*==================================================
    FILE EXTENSION
==================================================*/

function getFileExtension(filename) {

    const parts = String(filename).split(".");

    if (parts.length < 2) return "jpg";

    const extension = parts
        .pop()
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "");

    return extension || "jpg";

}


/*==================================================
    SAVING STATE
==================================================*/

function setSaving(saving) {

    if (!saveButton) return;

    saveButton.disabled = saving;

    saveButton.textContent = saving
        ? "Saving..."
        : "Save Settings";

}


/*==================================================
    MESSAGE
==================================================*/

function showMessage(text, type = "info") {

    if (!message) return;

    message.textContent = text;

    message.className = `settings-message ${type}`;

}


/*==================================================
    ADMIN ACCOUNT
==================================================*/

function loadCurrentAdminAccount() {

    const emailElement = document.getElementById(
        "currentAdminEmail"
    );

    if (!emailElement) return;

    const user = currentUser;

    if (user) {

        emailElement.textContent =
            user.email || user.username || "Admin";

    }

}


/*==================================================
    CHANGE PASSWORD
==================================================*/

const changePasswordButton = document.getElementById(
    "changePasswordButton"
);

if (changePasswordButton) {

    changePasswordButton.addEventListener(
        "click",
        changeAdminPassword
    );

}


async function changeAdminPassword() {

    const currentInput = document.getElementById("currentPassword");
    const newInput = document.getElementById("newPassword");
    const confirmInput = document.getElementById("confirmPassword");
    const passwordMessage = document.getElementById("passwordMessage");

    const currentPassword = currentInput?.value || "";
    const newPassword = newInput?.value || "";
    const confirmPassword = confirmInput?.value || "";

    if (!currentUser || !adminVerified) {
        showAdminAccountMessage(
            passwordMessage,
            "Admin authentication is required.",
            "error"
        );
        return;
    }

    if (!currentPassword) {
        showAdminAccountMessage(
            passwordMessage,
            "Please enter your current password.",
            "error"
        );
        currentInput?.focus();
        return;
    }

    if (!newPassword) {
        showAdminAccountMessage(
            passwordMessage,
            "Please enter a new password.",
            "error"
        );
        newInput?.focus();
        return;
    }

    if (newPassword !== confirmPassword) {
        showAdminAccountMessage(
            passwordMessage,
            "New password and confirm password do not match.",
            "error"
        );
        confirmInput?.focus();
        return;
    }

    try {
        if (changePasswordButton) {
            changePasswordButton.disabled = true;
            changePasswordButton.textContent = "Updating...";
        }

        showAdminAccountMessage(
            passwordMessage,
            "Updating password...",
            "info"
        );

        await changePassword(currentPassword, newPassword);

        if (currentInput) currentInput.value = "";
        if (newInput) newInput.value = "";
        if (confirmInput) confirmInput.value = "";

        showAdminAccountMessage(
            passwordMessage,
            "Password changed successfully.",
            "success"
        );
    } catch (error) {
        if (error?.status === 404 || error?.message === "Not found.") {
            showAdminAccountMessage(
                passwordMessage,
                "Please push & deploy the updated src/worker.js to your Cloudflare Worker to enable Change Password.",
                "error"
            );
        } else {
            showAdminAccountMessage(
                passwordMessage,
                error?.message || "Unable to change password.",
                "error"
            );
        }
    } finally {
        if (changePasswordButton) {
            changePasswordButton.disabled = false;
            changePasswordButton.textContent = "Change Password";
        }
    }

}


/*==================================================
    ADMIN MESSAGE
==================================================*/

function showAdminAccountMessage(element, text, type = "info") {

    if (!element) return;

    element.textContent = text;

    element.className = `admin-account-message ${type}`;

}


/*==================================================
    LOGOUT
==================================================*/

export async function logoutAdmin() {

    try {

        await signOut();

    } catch (error) {

        console.error("Logout error:", error);

    } finally {

        currentUser = null;
        adminVerified = false;

        window.location.replace("/admin/login.html");

    }

}


/*==================================================
    DANGER ZONE — DELETE ALL PRODUCTS (3-STEP CONFIRM)
==================================================*/

const dangerProductCountEl = document.getElementById("dangerProductCount");
const openDeleteAllProductsBtn = document.getElementById("openDeleteAllProductsBtn");
const deleteAllProductsMessage = document.getElementById("deleteAllProductsMessage");

const deleteProductsModal = document.getElementById("deleteProductsModal");
const deleteModalStepDots = document.getElementById("deleteModalStepDots");
const deleteModalBadge = document.getElementById("deleteModalBadge");
const deleteModalTitle = document.getElementById("deleteModalTitle");
const deleteModalBody = document.getElementById("deleteModalBody");
const deleteModalInputWrap = document.getElementById("deleteModalInputWrap");
const deleteAllConfirmInput = document.getElementById("deleteAllConfirmInput");
const deleteModalProgressWrap = document.getElementById("deleteModalProgressWrap");
const deleteModalProgressText = document.getElementById("deleteModalProgressText");
const deleteModalProgressPct = document.getElementById("deleteModalProgressPct");
const deleteModalProgressBar = document.getElementById("deleteModalProgressBar");
const deleteModalCancelBtn = document.getElementById("deleteModalCancelBtn");
const deleteModalConfirmBtn = document.getElementById("deleteModalConfirmBtn");

let cachedProductIds = [];
let deleteConfirmStep = 0; // 1, 2, 3, or 4 (done)
let isDeletingProducts = false;

async function refreshDangerProductCount() {
    if (!dangerProductCountEl) return [];

    try {
        const snap = await getDocs(collection(db, "products"));
        const ids = [];
        snap.forEach(docSnap => {
            if (docSnap.id) ids.push(docSnap.id);
        });
        cachedProductIds = ids;

        const count = ids.length;
        dangerProductCountEl.textContent =
            count === 1 ? "1 product" : `${count} products`;

        if (openDeleteAllProductsBtn) {
            openDeleteAllProductsBtn.disabled = count === 0;
        }

        return ids;
    } catch (error) {
        console.error("Failed to count products:", error);
        dangerProductCountEl.textContent = "Unavailable";
        return [];
    }
}

function showDangerMessage(text, type = "info") {
    if (!deleteAllProductsMessage) return;
    deleteAllProductsMessage.textContent = text;
    deleteAllProductsMessage.className = `settings-message ${type}`;
}

function renderDeleteStep(step) {
    deleteConfirmStep = step;
    const count = cachedProductIds.length;
    const plural = count === 1 ? "product" : "products";

    deleteModalBadge?.classList.remove("is-success");
    deleteModalProgressWrap?.classList.add("hidden");
    deleteModalProgressBar?.classList.remove("is-complete");
    deleteModalStepDots?.classList.remove("hidden");
    deleteModalCancelBtn?.classList.remove("hidden");
    if (deleteModalCancelBtn) deleteModalCancelBtn.disabled = false;

    const pills = deleteModalStepDots?.querySelectorAll(".danger-step-pill") || [];
    pills.forEach(pill => {
        const num = Number(pill.dataset.step);
        pill.classList.toggle("is-active", num === step);
        pill.classList.toggle("is-done", num < step);
    });

    if (step === 1) {
        if (deleteModalBadge) deleteModalBadge.textContent = "Confirmation 1 of 3";
        if (deleteModalTitle) deleteModalTitle.textContent = "Delete All Products?";
        if (deleteModalBody) {
            deleteModalBody.textContent =
                `You are about to permanently delete all ${count} ${plural} from your store. This action cannot be undone.`;
        }
        deleteModalInputWrap?.classList.add("hidden");
        if (deleteModalConfirmBtn) {
            deleteModalConfirmBtn.textContent = "Yes, Continue (1/3)";
            deleteModalConfirmBtn.disabled = false;
        }
    } else if (step === 2) {
        if (deleteModalBadge) deleteModalBadge.textContent = "Confirmation 2 of 3";
        if (deleteModalTitle) deleteModalTitle.textContent = "Are You Absolutely Sure?";
        if (deleteModalBody) {
            deleteModalBody.textContent =
                `All ${count} ${plural}, including prices, images, variants, and custom options, will be erased permanently. Export an Excel backup first if you might need them later.`;
        }
        deleteModalInputWrap?.classList.add("hidden");
        if (deleteModalConfirmBtn) {
            deleteModalConfirmBtn.textContent = "Yes, I'm Sure (2/3)";
            deleteModalConfirmBtn.disabled = false;
        }
    } else if (step === 3) {
        if (deleteModalBadge) deleteModalBadge.textContent = "Final Confirmation (3 of 3)";
        if (deleteModalTitle) deleteModalTitle.textContent = "Final Warning — Delete Everything";
        if (deleteModalBody) {
            deleteModalBody.textContent =
                `This is your final confirmation. All ${count} ${plural} will be permanently deleted right away.`;
        }
        deleteModalInputWrap?.classList.remove("hidden");
        if (deleteAllConfirmInput) {
            deleteAllConfirmInput.value = "";
            setTimeout(() => deleteAllConfirmInput.focus(), 40);
        }
        if (deleteModalConfirmBtn) {
            deleteModalConfirmBtn.textContent = "Delete All Products (3/3)";
            deleteModalConfirmBtn.disabled = true;
        }
    }
}

async function openDeleteProductsFlow() {
    if (isDeletingProducts) return;
    if (!currentUser || !adminVerified) {
        showDangerMessage("Admin authentication is required.", "error");
        return;
    }

    const ids = await refreshDangerProductCount();
    if (ids.length === 0) {
        showDangerMessage("There are no products to delete.", "info");
        return;
    }

    showDangerMessage("", "info");
    renderDeleteStep(1);
    deleteProductsModal?.classList.remove("hidden");
}

function closeDeleteProductsModal() {
    if (isDeletingProducts) return;
    deleteProductsModal?.classList.add("hidden");
    deleteConfirmStep = 0;
    if (deleteAllConfirmInput) deleteAllConfirmInput.value = "";
}

async function runDeleteAllProducts() {
    if (isDeletingProducts) return;

    // Fetch latest product IDs right before deleting so nothing is missed
    const ids = await refreshDangerProductCount();
    const total = ids.length;

    if (total === 0) {
        closeDeleteProductsModal();
        showDangerMessage("There are no products left to delete.", "info");
        return;
    }

    isDeletingProducts = true;
    deleteModalInputWrap?.classList.add("hidden");
    deleteModalProgressWrap?.classList.remove("hidden");
    deleteModalCancelBtn?.classList.add("hidden");
    if (deleteModalConfirmBtn) {
        deleteModalConfirmBtn.disabled = true;
        deleteModalConfirmBtn.textContent = "Deleting...";
    }
    if (deleteModalBadge) deleteModalBadge.textContent = "Deleting Catalog";
    if (deleteModalTitle) deleteModalTitle.textContent = "Deleting All Products...";
    if (deleteModalBody) {
        deleteModalBody.textContent = "Please keep this tab open until deletion reaches 100%.";
    }

    const updateProgress = (pct, label) => {
        const clamped = Math.max(0, Math.min(100, Math.round(pct)));
        if (deleteModalProgressPct) deleteModalProgressPct.textContent = `${clamped}%`;
        if (deleteModalProgressBar) deleteModalProgressBar.style.width = `${clamped}%`;
        if (deleteModalProgressText) deleteModalProgressText.textContent = label;
    };

    updateProgress(0, `Starting deletion of ${total} products...`);
    await new Promise(resolve => requestAnimationFrame(resolve));

    let deletedCount = 0;
    let errorCount = 0;

    for (let i = 0; i < total; i++) {
        const productId = ids[i];
        const startPct = Math.round(((i + 0.15) / total) * 95);
        updateProgress(startPct, `Deleting product ${i + 1} of ${total}...`);

        try {
            await deleteDoc(doc(db, "products", productId));
            deletedCount += 1;
        } catch (err) {
            console.error(`Failed to delete product ${productId}:`, err);
            errorCount += 1;
        }

        const donePct = Math.round(((i + 1) / total) * 95);
        updateProgress(donePct, `Deleted ${deletedCount} of ${total} products...`);
    }

    updateProgress(98, "Verifying catalog...");
    await refreshDangerProductCount();

    updateProgress(100, "Deletion complete.");
    deleteModalProgressBar?.classList.add("is-complete");
    isDeletingProducts = false;
    deleteConfirmStep = 4;

    if (deleteModalBadge) {
        deleteModalBadge.textContent = errorCount > 0 ? "Completed with Errors" : "Completed";
        if (errorCount === 0) deleteModalBadge.classList.add("is-success");
    }
    if (deleteModalTitle) {
        deleteModalTitle.textContent =
            errorCount > 0 ? "Deletion Finished with Warnings" : "All Products Deleted";
    }
    if (deleteModalBody) {
        deleteModalBody.textContent =
            errorCount > 0
                ? `Deleted ${deletedCount} products, but ${errorCount} failed to delete.`
                : `Successfully deleted all ${deletedCount} products from your store.`;
    }
    if (deleteModalConfirmBtn) {
        deleteModalConfirmBtn.textContent = "Done";
        deleteModalConfirmBtn.disabled = false;
    }

    showDangerMessage(
        errorCount > 0
            ? `Deleted ${deletedCount} products (${errorCount} failed).`
            : `Successfully deleted all ${deletedCount} products.`,
        errorCount > 0 ? "error" : "success"
    );
}

openDeleteAllProductsBtn?.addEventListener("click", openDeleteProductsFlow);

deleteAllConfirmInput?.addEventListener("input", () => {
    if (deleteConfirmStep !== 3 || !deleteModalConfirmBtn) return;
    const matched = deleteAllConfirmInput.value.trim().toUpperCase() === "DELETE ALL";
    deleteModalConfirmBtn.disabled = !matched;
});

deleteModalCancelBtn?.addEventListener("click", closeDeleteProductsModal);

deleteModalConfirmBtn?.addEventListener("click", async () => {
    if (isDeletingProducts) return;

    if (deleteConfirmStep === 1) {
        renderDeleteStep(2);
    } else if (deleteConfirmStep === 2) {
        renderDeleteStep(3);
    } else if (deleteConfirmStep === 3) {
        const matched =
            (deleteAllConfirmInput?.value || "").trim().toUpperCase() === "DELETE ALL";
        if (!matched) return;
        await runDeleteAllProducts();
    } else if (deleteConfirmStep === 4) {
        closeDeleteProductsModal();
    }
});

deleteProductsModal?.addEventListener("click", event => {
    if (event.target === deleteProductsModal && !isDeletingProducts) {
        closeDeleteProductsModal();
    }
});

document.addEventListener("keydown", event => {
    if (
        event.key === "Escape" &&
        !isDeletingProducts &&
        !deleteProductsModal?.classList.contains("hidden")
    ) {
        closeDeleteProductsModal();
    }
});


/*==================================================
    SHIPROCKET SETTINGS (PRIVATE SERVER ENDPOINT)
==================================================*/

const shiprocketEnabledInput = document.getElementById("shiprocketEnabled");
const shiprocketAutoSyncInput = document.getElementById("shiprocketAutoSync");
const shiprocketEmailInput = document.getElementById("shiprocketEmail");
const shiprocketPasswordInput = document.getElementById("shiprocketPassword");
const shiprocketPasswordHint = document.getElementById("shiprocketPasswordHint");
const shiprocketPickupLocationInput = document.getElementById("shiprocketPickupLocation");
const shiprocketPickupPincodeInput = document.getElementById("shiprocketPickupPincode");
const shiprocketPickupSuggestions = document.getElementById("shiprocketPickupSuggestions");
const shiprocketWeightInput = document.getElementById("shiprocketWeight");
const shiprocketLengthInput = document.getElementById("shiprocketLength");
const shiprocketBreadthInput = document.getElementById("shiprocketBreadth");
const shiprocketHeightInput = document.getElementById("shiprocketHeight");
const shiprocketWebhookUrlInput = document.getElementById("shiprocketWebhookUrl");
const shiprocketWebhookSecretInput = document.getElementById("shiprocketWebhookSecret");
const shiprocketWebhookHint = document.getElementById("shiprocketWebhookHint");
const shiprocketStatusBadge = document.getElementById("shiprocketStatusBadge");
const copyShiprocketWebhookBtn = document.getElementById("copyShiprocketWebhookBtn");
const testShiprocketBtn = document.getElementById("testShiprocketBtn");
const saveShiprocketBtn = document.getElementById("saveShiprocketBtn");
const shiprocketMessageEl = document.getElementById("shiprocketMessage");

function showShiprocketMessage(text, type = "info") {
    if (!shiprocketMessageEl) return;
    shiprocketMessageEl.textContent = text;
    shiprocketMessageEl.className = `settings-message ${type}`;
}

function updateShiprocketStatusUi(cfg) {
    if (!shiprocketStatusBadge) return;
    const isConnected = Boolean(cfg?.enabled && cfg?.email && cfg?.hasPassword);
    shiprocketStatusBadge.textContent = isConnected ? "Connected" : "Not Connected";
    shiprocketStatusBadge.classList.toggle("is-active", isConnected);

    if (shiprocketPasswordHint) {
        shiprocketPasswordHint.textContent = cfg?.hasPassword ? "(Saved)" : "";
    }
    if (shiprocketWebhookHint) {
        shiprocketWebhookHint.textContent = cfg?.hasWebhookSecret ? "(Token Saved)" : "";
    }
}

function collectShiprocketFormPayload(extra = {}) {
    return {
        enabled: Boolean(shiprocketEnabledInput?.checked),
        autoSyncOrders: Boolean(shiprocketAutoSyncInput?.checked),
        email: (shiprocketEmailInput?.value || "").trim(),
        password: shiprocketPasswordInput?.value || "",
        pickupLocation: (shiprocketPickupLocationInput?.value || "").trim() || "Primary",
        pickupPincode: (shiprocketPickupPincodeInput?.value || "").replace(/\D/g, "").slice(0, 6),
        defaultWeight: Number(shiprocketWeightInput?.value || 0.5) || 0.5,
        defaultLength: Number(shiprocketLengthInput?.value || 15) || 15,
        defaultBreadth: Number(shiprocketBreadthInput?.value || 12) || 12,
        defaultHeight: Number(shiprocketHeightInput?.value || 10) || 10,
        webhookSecret: (shiprocketWebhookSecretInput?.value || "").trim(),
        ...extra
    };
}

function renderPickupLocationSuggestions(locations) {
    if (!shiprocketPickupSuggestions) return;
    shiprocketPickupSuggestions.innerHTML = "";
    if (!Array.isArray(locations) || !locations.length) {
        shiprocketPickupSuggestions.classList.add("hidden");
        return;
    }

    const label = document.createElement("div");
    label.textContent = "Detected Shiprocket Pickup Locations (click to fill):";
    const list = document.createElement("div");
    list.className = "shiprocket-pickup-list";

    locations.forEach(loc => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "shiprocket-pickup-btn";
        const detail = [loc.name, loc.pincode ? `(${loc.pincode})` : "", loc.city]
            .filter(Boolean)
            .join(" ");
        btn.textContent = detail;
        btn.addEventListener("click", () => {
            if (shiprocketPickupLocationInput && loc.name) {
                shiprocketPickupLocationInput.value = loc.name;
            }
            if (shiprocketPickupPincodeInput && loc.pincode) {
                shiprocketPickupPincodeInput.value = String(loc.pincode).replace(/\D/g, "").slice(0, 6);
            }
            showShiprocketMessage(
                `Selected pickup location "${loc.name}". Click Save Shiprocket Settings to apply.`,
                "info"
            );
        });
        list.appendChild(btn);
    });

    shiprocketPickupSuggestions.appendChild(label);
    shiprocketPickupSuggestions.appendChild(list);
    shiprocketPickupSuggestions.classList.remove("hidden");
}

async function loadShiprocketSettings() {
    if (!shiprocketEmailInput) return;
    try {
        const resp = await fetch("/api/shiprocket/settings", {
            method: "GET",
            credentials: "include",
            headers: { "X-Requested-With": "XMLHttpRequest" }
        });
        const data = await resp.json().catch(() => null);
        if (!resp.ok || !data) return;

        if (shiprocketEnabledInput) shiprocketEnabledInput.checked = Boolean(data.enabled);
        if (shiprocketAutoSyncInput) shiprocketAutoSyncInput.checked = data.autoSyncOrders !== false;
        if (shiprocketEmailInput) shiprocketEmailInput.value = data.email || "";
        if (shiprocketPasswordInput) shiprocketPasswordInput.value = "";
        if (shiprocketPickupLocationInput) shiprocketPickupLocationInput.value = data.pickupLocation || "Primary";
        if (shiprocketPickupPincodeInput) shiprocketPickupPincodeInput.value = data.pickupPincode || "";
        if (shiprocketWeightInput) shiprocketWeightInput.value = String(data.defaultWeight ?? 0.5);
        if (shiprocketLengthInput) shiprocketLengthInput.value = String(data.defaultLength ?? 15);
        if (shiprocketBreadthInput) shiprocketBreadthInput.value = String(data.defaultBreadth ?? 12);
        if (shiprocketHeightInput) shiprocketHeightInput.value = String(data.defaultHeight ?? 10);
        if (shiprocketWebhookUrlInput) {
            shiprocketWebhookUrlInput.value = data.webhookUrl || `${window.location.origin}/api/shiprocket/webhook`;
        }
        if (shiprocketWebhookSecretInput) shiprocketWebhookSecretInput.value = "";

        updateShiprocketStatusUi(data);
    } catch (err) {
        console.warn("Could not load Shiprocket settings:", err);
    }
}

saveShiprocketBtn?.addEventListener("click", async () => {
    const payload = collectShiprocketFormPayload();
    if (payload.pickupPincode && !/^\d{6}$/.test(payload.pickupPincode)) {
        showShiprocketMessage("Pickup pincode must be 6 digits.", "error");
        return;
    }

    saveShiprocketBtn.disabled = true;
    saveShiprocketBtn.textContent = "Saving...";
    showShiprocketMessage("Saving Shiprocket settings...", "info");

    try {
        const resp = await fetch("/api/shiprocket/settings", {
            method: "POST",
            credentials: "include",
            headers: {
                "Content-Type": "application/json",
                "X-Requested-With": "XMLHttpRequest"
            },
            body: JSON.stringify(payload)
        });
        const data = await resp.json().catch(() => null);
        if (!resp.ok || !data?.ok) {
            throw new Error(data?.error || "Failed to save Shiprocket settings.");
        }

        if (shiprocketPasswordInput) shiprocketPasswordInput.value = "";
        if (shiprocketWebhookSecretInput) shiprocketWebhookSecretInput.value = "";
        updateShiprocketStatusUi(data);
        showShiprocketMessage("Shiprocket settings saved securely!", "success");
    } catch (err) {
        showShiprocketMessage(err?.message || "Failed to save Shiprocket settings.", "error");
    } finally {
        saveShiprocketBtn.disabled = false;
        saveShiprocketBtn.textContent = "Save Shiprocket Settings";
    }
});

testShiprocketBtn?.addEventListener("click", async () => {
    const payload = collectShiprocketFormPayload({ action: "test" });
    if (!payload.email) {
        showShiprocketMessage("Please enter your Shiprocket API user email first.", "error");
        return;
    }

    testShiprocketBtn.disabled = true;
    testShiprocketBtn.textContent = "Testing...";
    showShiprocketMessage("Connecting to Shiprocket API...", "info");

    try {
        const resp = await fetch("/api/shiprocket/settings", {
            method: "POST",
            credentials: "include",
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

        showShiprocketMessage(data.message || "Connected to Shiprocket!", "success");
        if (Array.isArray(data.pickupLocations) && data.pickupLocations.length) {
            renderPickupLocationSuggestions(data.pickupLocations);
            if (!shiprocketPickupPincodeInput?.value && data.pickupLocations[0]?.pincode) {
                shiprocketPickupPincodeInput.value = String(data.pickupLocations[0].pincode).replace(/\D/g, "").slice(0, 6);
            }
            if ((!shiprocketPickupLocationInput?.value || shiprocketPickupLocationInput.value === "Primary") && data.pickupLocations[0]?.name) {
                shiprocketPickupLocationInput.value = data.pickupLocations[0].name;
            }
        }
    } catch (err) {
        showShiprocketMessage(err?.message || "Shiprocket connection test failed.", "error");
    } finally {
        testShiprocketBtn.disabled = false;
        testShiprocketBtn.textContent = "Test Connection";
    }
});

copyShiprocketWebhookBtn?.addEventListener("click", async () => {
    const urlValue = shiprocketWebhookUrlInput?.value || "";
    if (!urlValue) return;
    try {
        await navigator.clipboard.writeText(urlValue);
        copyShiprocketWebhookBtn.textContent = "Copied!";
        setTimeout(() => {
            copyShiprocketWebhookBtn.textContent = "Copy";
        }, 1600);
    } catch {
        shiprocketWebhookUrlInput?.select();
    }
});

loadShiprocketSettings();


/*==================================================
    EXPORT
==================================================*/

export {
    loadSettings
};

