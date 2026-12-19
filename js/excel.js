import {
  db,
  collection,
  doc,
  getDocs,
  getDoc,
  addDoc,
  updateDoc
} from "./cloudflare-api.js";

/* ==================================================
   STATE
================================================== */

let allProducts = [];
let productsById = new Map();
let allCategories = [];
let categoriesById = new Map();
let allTags = [];
let tagsBySlug = new Map();

const selectedExportIds = new Set();

let parsedImportRows = [];
let isUploading = false;

/* ==================================================
   DOM ELEMENTS
================================================== */

const statusBanner = document.getElementById("statusBanner");
const statusMessage = document.getElementById("statusMessage");
const btnCloseStatus = document.getElementById("btnCloseStatus");

const tabButtons = document.querySelectorAll(".ex-tab");
const panelExport = document.getElementById("panelExport");
const panelImport = document.getElementById("panelImport");

const quickAllCount = document.getElementById("quickAllCount");
const tabExportCount = document.getElementById("tabExportCount");
const tabImportCount = document.getElementById("tabImportCount");

// Export DOM
const btnDownloadTemplate = document.getElementById("btnDownloadTemplate");
const btnQuickExportAll = document.getElementById("btnQuickExportAll");
const exportSearch = document.getElementById("exportSearch");
const exportCategoryFilter = document.getElementById("exportCategoryFilter");
const exportSubCategoryFilter = document.getElementById("exportSubCategoryFilter");
const exportTagFilter = document.getElementById("exportTagFilter");
const exportStockFilter = document.getElementById("exportStockFilter");
const btnSelectVisible = document.getElementById("btnSelectVisible");
const btnSelectAllProducts = document.getElementById("btnSelectAllProducts");
const btnClearExportSelection = document.getElementById("btnClearExportSelection");
const btnRefreshCatalog = document.getElementById("btnRefreshCatalog");
const btnDownloadSelected = document.getElementById("btnDownloadSelected");
const btnDownloadSelectedCount = document.getElementById("btnDownloadSelectedCount");
const btnDownloadAll = document.getElementById("btnDownloadAll");
const btnDownloadAllCount = document.getElementById("btnDownloadAllCount");
const exportFilteredCount = document.getElementById("exportFilteredCount");
const exportSelectedCount = document.getElementById("exportSelectedCount");
const checkAllExportVisible = document.getElementById("checkAllExportVisible");
const exportTableBody = document.getElementById("exportTableBody");

// Import DOM
const excelDropzone = document.getElementById("excelDropzone");
const excelUpload = document.getElementById("excelUpload");
const uploadedFileMeta = document.getElementById("uploadedFileMeta");
const importPreviewSection = document.getElementById("importPreviewSection");
const statTotalRows = document.getElementById("statTotalRows");
const statSelectedRows = document.getElementById("statSelectedRows");
const statCreateRows = document.getElementById("statCreateRows");
const statUpdateRows = document.getElementById("statUpdateRows");
const autoCreatePreview = document.getElementById("autoCreatePreview");
const importProgressWrap = document.getElementById("importProgressWrap");
const importProgressText = document.getElementById("importProgressText");
const importProgressPct = document.getElementById("importProgressPct");
const importProgressBar = document.getElementById("importProgressBar");
const importModeSelect = document.getElementById("importModeSelect");
const btnImportSelectAll = document.getElementById("btnImportSelectAll");
const btnImportClear = document.getElementById("btnImportClear");
const btnResetImport = document.getElementById("btnResetImport");
const btnUploadSelected = document.getElementById("btnUploadSelected");
const btnUploadSelectedCount = document.getElementById("btnUploadSelectedCount");
const btnUploadAll = document.getElementById("btnUploadAll");
const btnUploadAllCount = document.getElementById("btnUploadAllCount");
const checkAllImportRows = document.getElementById("checkAllImportRows");
const importTableBody = document.getElementById("importTableBody");

// Upload Progress Modal DOM
const uploadProgressModal = document.getElementById("uploadProgressModal");
const uploadModalIcon = document.getElementById("uploadModalIcon");
const uploadModalSpinner = document.getElementById("uploadModalSpinner");
const uploadModalCheck = document.getElementById("uploadModalCheck");
const uploadModalTitle = document.getElementById("uploadModalTitle");
const uploadModalSubtitle = document.getElementById("uploadModalSubtitle");
const uploadModalPct = document.getElementById("uploadModalPct");
const uploadModalStep = document.getElementById("uploadModalStep");
const uploadModalBar = document.getElementById("uploadModalBar");
const uploadModalCreated = document.getElementById("uploadModalCreated");
const uploadModalUpdated = document.getElementById("uploadModalUpdated");
const uploadModalTaxonomy = document.getElementById("uploadModalTaxonomy");
const uploadModalErrors = document.getElementById("uploadModalErrors");
const uploadModalHint = document.getElementById("uploadModalHint");
const btnCloseUploadModal = document.getElementById("btnCloseUploadModal");

/* ==================================================
   COLUMN DEFINITIONS & FORMAT GUIDE
================================================== */

const EXCEL_COLUMNS = [
  "productId",
  "name",
  "description",
  "basePrice",
  "salePrice",
  "inStock",
  "isBestseller",
  "category",
  "subCategory",
  "tags",
  "images",
  "colors",
  "sizes",
  "customOptions",
  "shippingType",
  "shippingAmount",
  "allowOnline",
  "onlineDiscountType",
  "onlineDiscountValue",
  "allowCOD",
  "codDiscountType",
  "codDiscountValue",
  "allowAdvance",
  "advanceType",
  "advanceValue",
  "advanceDiscountType",
  "advanceDiscountValue",
  "relatedDesigns"
];

const FORMAT_GUIDE_ROWS = [
  {
    Column: "productId",
    Required: "No",
    Example: "(leave blank for new)",
    Notes: "Leave blank to create a new product. Keep an existing productId to update that product."
  },
  {
    Column: "name",
    Required: "Yes",
    Example: "Luxury Acrylic Name Plate",
    Notes: "Product title shown on storefront."
  },
  {
    Column: "description",
    Required: "No",
    Example: "Weatherproof laser-cut acrylic plate with golden lettering.",
    Notes: "Full product description."
  },
  {
    Column: "basePrice",
    Required: "Yes",
    Example: "2499",
    Notes: "Original / MRP price (numeric)."
  },
  {
    Column: "salePrice",
    Required: "No",
    Example: "1499",
    Notes: "Selling price (defaults to basePrice if empty)."
  },
  {
    Column: "inStock",
    Required: "No",
    Example: "true",
    Notes: "true or false (default: true)."
  },
  {
    Column: "isBestseller",
    Required: "No",
    Example: "false",
    Notes: "true or false (default: false)."
  },
  {
    Column: "category",
    Required: "No",
    Example: "Name Plates",
    Notes: "Main category name. Auto-created if it does not exist yet."
  },
  {
    Column: "subCategory",
    Required: "No",
    Example: "Acrylic Name Plate",
    Notes: "Subcategory under category. Auto-created under that category if missing."
  },
  {
    Column: "tags",
    Required: "No",
    Example: "FOR HOME, LED, Bestseller",
    Notes: "Comma-separated tag names or slugs. Missing tags are auto-created in Tags."
  },
  {
    Column: "images",
    Required: "No",
    Example: "https://example.com/1.jpg, https://example.com/2.jpg",
    Notes: "Comma-separated (or newline-separated) image URLs."
  },
  {
    Column: "colors",
    Required: "No",
    Example: "Black|0|true; Gold|200|true",
    Notes: "Format: name|price|required separated by ; (JSON array also accepted)."
  },
  {
    Column: "sizes",
    Required: "No",
    Example: "12x6 in|0|true|common|; 18x12 in|500|true|paid|150; 24x12 in|900|true|free|0",
    Notes: "Format: name|price|required|shippingMode|shippingAmount separated by ; (shippingMode: common, free, paid)."
  },
  {
    Column: "customOptions",
    Required: "No",
    Example: "text|Name on Plate|0|true; image|Upload Logo|100|false; dropdown|Font Style|0|true|Classic:0,3D Gold:250",
    Notes: "Format: type|label|price|required|choices separated by ; (types: text, textarea, image, file, checkbox, dropdown). JSON array also accepted."
  },
  {
    Column: "shippingType",
    Required: "No",
    Example: "free",
    Notes: "Product default shipping: free or paid (default: free)."
  },
  {
    Column: "shippingAmount",
    Required: "No",
    Example: "0",
    Notes: "Product default shipping fee when shippingType is paid."
  },
  {
    Column: "allowOnline",
    Required: "No",
    Example: "true",
    Notes: "Enable full online payment: true or false (default: true)."
  },
  {
    Column: "onlineDiscountType",
    Required: "No",
    Example: "percent",
    Notes: "none, percent, or flat (default: none)."
  },
  {
    Column: "onlineDiscountValue",
    Required: "No",
    Example: "5",
    Notes: "Online payment discount number (default: 0)."
  },
  {
    Column: "allowCOD",
    Required: "No",
    Example: "true",
    Notes: "Enable Cash on Delivery: true or false (default: false)."
  },
  {
    Column: "codDiscountType",
    Required: "No",
    Example: "none",
    Notes: "none, percent, or flat (default: none)."
  },
  {
    Column: "codDiscountValue",
    Required: "No",
    Example: "0",
    Notes: "COD discount number (default: 0)."
  },
  {
    Column: "allowAdvance",
    Required: "No",
    Example: "true",
    Notes: "Enable partial advance payment: true or false (default: false)."
  },
  {
    Column: "advanceType",
    Required: "No",
    Example: "percent",
    Notes: "percent or fixed (default: percent)."
  },
  {
    Column: "advanceValue",
    Required: "No",
    Example: "25",
    Notes: "Advance percentage or fixed rupee amount (default: 0)."
  },
  {
    Column: "advanceDiscountType",
    Required: "No",
    Example: "none",
    Notes: "none, percent, or flat (default: none)."
  },
  {
    Column: "advanceDiscountValue",
    Required: "No",
    Example: "0",
    Notes: "Advance discount number (default: 0)."
  },
  {
    Column: "relatedDesigns",
    Required: "No",
    Example: "prod_id_1, prod_id_2",
    Notes: "Comma-separated product IDs or exact product names (synced bidirectionally)."
  }
];

/* ==================================================
   UTILITIES
================================================== */

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function slugify(text) {
  return String(text || "")
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/\s+/g, "-");
}

function normalizeHeaderKey(key) {
  return String(key || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function buildNormalizedRow(rawRow) {
  const normalized = {};
  for (const [k, v] of Object.entries(rawRow || {})) {
    const nk = normalizeHeaderKey(k);
    if (nk && !(nk in normalized)) {
      normalized[nk] = v;
    }
  }
  return normalized;
}

function getCell(normRow, aliases) {
  for (const alias of aliases) {
    const key = normalizeHeaderKey(alias);
    if (key in normRow) {
      const val = normRow[key];
      if (val !== undefined && val !== null && String(val).trim() !== "") {
        return val;
      }
    }
  }
  return "";
}

function parseBool(value, defaultValue = false) {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  const s = String(value ?? "").trim().toLowerCase();
  if (!s) return defaultValue;
  if (["true", "yes", "y", "1", "on", "enabled"].includes(s)) return true;
  if (["false", "no", "n", "0", "off", "disabled"].includes(s)) return false;
  return defaultValue;
}

function parseNum(value, defaultValue = 0) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const cleaned = String(value ?? "")
    .replace(/[₹$,\s]/g, "")
    .trim();
  if (!cleaned) return defaultValue;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : defaultValue;
}

function normalizeDiscountType(value) {
  const s = String(value ?? "").trim().toLowerCase();
  if (s === "percent" || s === "percentage" || s === "%") return "percent";
  if (s === "flat" || s === "fixed" || s === "amount") return "flat";
  return "none";
}

function normalizeAdvanceType(value) {
  const s = String(value ?? "").trim().toLowerCase();
  if (s === "fixed" || s === "flat" || s === "amount") return "fixed";
  return "percent";
}

function normalizeShippingType(value) {
  const s = String(value ?? "").trim().toLowerCase();
  return s === "paid" ? "paid" : "free";
}

function normalizeSizeShippingMode(value) {
  const s = String(value ?? "").trim().toLowerCase();
  if (s === "free") return "free";
  if (s === "paid") return "paid";
  return "common";
}

function showStatus(message, type = "info") {
  if (!statusBanner || !statusMessage) return;
  statusBanner.classList.remove("hidden", "is-success", "is-error", "is-info");
  statusBanner.classList.add(`is-${type}`);
  statusMessage.innerHTML = message;
}

function hideStatus() {
  statusBanner?.classList.add("hidden");
}

function formatDateStamp() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function splitList(raw, regex = /[\n,]+/) {
  if (Array.isArray(raw)) {
    return raw.map(v => String(v ?? "").trim()).filter(Boolean);
  }
  const str = String(raw ?? "").trim();
  if (!str) return [];
  if (str.startsWith("[")) {
    try {
      const arr = JSON.parse(str);
      if (Array.isArray(arr)) {
        return arr.map(v => String(v ?? "").trim()).filter(Boolean);
      }
    } catch {
      // fall through to delimiter split
    }
  }
  return str
    .split(regex)
    .map(v => v.trim())
    .filter(Boolean);
}

/* ==================================================
   SERIALIZERS (PRODUCT -> EXCEL ROW)
================================================== */

function serializeColors(colors) {
  if (!Array.isArray(colors) || colors.length === 0) return "";
  const hasUnsafeChars = colors.some(c => /[|;]/.test(String(c?.name || "")));
  if (hasUnsafeChars) {
    return JSON.stringify(
      colors.map(c => ({
        name: String(c?.name || "").trim(),
        price: parseNum(c?.price, 0),
        required: Boolean(c?.required)
      }))
    );
  }
  return colors
    .filter(c => String(c?.name || "").trim())
    .map(c => `${String(c.name).trim()}|${parseNum(c.price, 0)}|${Boolean(c.required)}`)
    .join("; ");
}

function serializeSizes(sizes) {
  if (!Array.isArray(sizes) || sizes.length === 0) return "";
  const hasUnsafeChars = sizes.some(s => /[|;]/.test(String(s?.name || "")));
  if (hasUnsafeChars) {
    return JSON.stringify(
      sizes.map(s => {
        const shippingMode = normalizeSizeShippingMode(s?.shippingMode);
        const shippingAmount =
          shippingMode === "paid"
            ? parseNum(s?.shippingAmount, 0)
            : shippingMode === "free"
              ? 0
              : null;
        return {
          name: String(s?.name || "").trim(),
          price: parseNum(s?.price, 0),
          required: Boolean(s?.required),
          shippingMode,
          shippingAmount
        };
      })
    );
  }
  return sizes
    .filter(s => String(s?.name || "").trim())
    .map(s => {
      const mode = normalizeSizeShippingMode(s.shippingMode);
      const amt =
        mode === "paid"
          ? parseNum(s.shippingAmount, 0)
          : mode === "free"
            ? 0
            : "";
      return `${String(s.name).trim()}|${parseNum(s.price, 0)}|${Boolean(s.required)}|${mode}|${amt}`;
    })
    .join("; ");
}

function serializeCustomOptions(customOptions) {
  if (!Array.isArray(customOptions) || customOptions.length === 0) return "";

  const hasUnsafeChars = customOptions.some(opt => {
    if (/[|;]/.test(String(opt?.label || "")) || /[|;]/.test(String(opt?.type || ""))) {
      return true;
    }
    if (Array.isArray(opt?.choices)) {
      return opt.choices.some(ch => /[|;,:]/u.test(String(ch?.name || "")));
    }
    return false;
  });

  if (hasUnsafeChars) {
    return JSON.stringify(customOptions);
  }

  return customOptions
    .filter(opt => String(opt?.label || "").trim())
    .map(opt => {
      const type = String(opt.type || "text").trim();
      const label = String(opt.label || "").trim();
      const price = parseNum(opt.price, 0);
      const required = Boolean(opt.required);
      if (type === "dropdown" && Array.isArray(opt.choices) && opt.choices.length > 0) {
        const choicesStr = opt.choices
          .filter(ch => String(ch?.name || "").trim())
          .map(ch => `${String(ch.name).trim()}:${parseNum(ch.price, 0)}`)
          .join(",");
        return `${type}|${label}|${price}|${required}|${choicesStr}`;
      }
      return `${type}|${label}|${price}|${required}`;
    })
    .join("; ");
}

function productToExcelRow(product) {
  const cat = product.categoryId ? categoriesById.get(product.categoryId) : null;
  const subCat = product.subCategoryId ? categoriesById.get(product.subCategoryId) : null;

  const tagNames = (Array.isArray(product.tags) ? product.tags : [])
    .map(slugOrName => {
      const slug = slugify(slugOrName);
      const found = tagsBySlug.get(slug);
      return found?.name || String(slugOrName || "").trim();
    })
    .filter(Boolean);

  const ps = product.paymentSettings || {};
  const online = ps.online || {};
  const cod = ps.cod || {};
  const advance = ps.advance || {};

  const shippingType = normalizeShippingType(product.shipping?.type);
  const shippingAmount = shippingType === "paid" ? parseNum(product.shipping?.amount, 0) : 0;

  return {
    productId: product.id || "",
    name: product.name || "",
    description: product.description || "",
    basePrice: parseNum(product.basePrice, 0),
    salePrice:
      product.salePrice !== undefined && product.salePrice !== null && product.salePrice !== ""
        ? parseNum(product.salePrice, parseNum(product.basePrice, 0))
        : parseNum(product.basePrice, 0),
    inStock: product.inStock !== false,
    isBestseller: Boolean(product.isBestseller),
    category: cat?.name || "",
    subCategory: subCat?.name || "",
    tags: tagNames.join(", "),
    images: (Array.isArray(product.images) ? product.images : []).filter(Boolean).join(", "),
    colors: serializeColors(product.variants?.colors || []),
    sizes: serializeSizes(product.variants?.sizes || []),
    customOptions: serializeCustomOptions(product.customOptions || []),
    shippingType,
    shippingAmount,
    allowOnline: online.enabled !== undefined ? Boolean(online.enabled) : true,
    onlineDiscountType: normalizeDiscountType(online.discountType),
    onlineDiscountValue: parseNum(online.discountValue, 0),
    allowCOD: Boolean(cod.enabled),
    codDiscountType: normalizeDiscountType(cod.discountType),
    codDiscountValue: parseNum(cod.discountValue, 0),
    allowAdvance: Boolean(advance.enabled),
    advanceType: normalizeAdvanceType(advance.type),
    advanceValue: parseNum(advance.value, 0),
    advanceDiscountType: normalizeDiscountType(advance.discountType),
    advanceDiscountValue: parseNum(advance.discountValue, 0),
    relatedDesigns: (Array.isArray(product.relatedDesigns) ? product.relatedDesigns : [])
      .filter(Boolean)
      .join(", ")
  };
}

/* ==================================================
   PARSERS (EXCEL CELL -> STRUCTURED PRODUCT DATA)
================================================== */

function parseColorsCell(raw) {
  const str = String(raw ?? "").trim();
  if (!str) return [];

  if (str.startsWith("[")) {
    try {
      const parsed = JSON.parse(str);
      if (Array.isArray(parsed)) {
        return parsed
          .map(c => ({
            name: String(c?.name || "").trim(),
            price: parseNum(c?.price, 0),
            required: parseBool(c?.required, false)
          }))
          .filter(c => c.name);
      }
    } catch {
      // fall through
    }
  }

  return str
    .split(";")
    .map(chunk => chunk.trim())
    .filter(Boolean)
    .map(chunk => {
      const [name, price, required] = chunk.split("|").map(part => part.trim());
      return {
        name: name || "",
        price: parseNum(price, 0),
        required: parseBool(required, false)
      };
    })
    .filter(c => c.name);
}

function parseSizesCell(raw) {
  const str = String(raw ?? "").trim();
  if (!str) return [];

  if (str.startsWith("[")) {
    try {
      const parsed = JSON.parse(str);
      if (Array.isArray(parsed)) {
        return parsed
          .map(s => {
            const shippingMode = normalizeSizeShippingMode(s?.shippingMode);
            const shippingAmount =
              shippingMode === "paid"
                ? parseNum(s?.shippingAmount, 0)
                : shippingMode === "free"
                  ? 0
                  : null;
            return {
              name: String(s?.name || "").trim(),
              price: parseNum(s?.price, 0),
              required: parseBool(s?.required, false),
              shippingMode,
              shippingAmount
            };
          })
          .filter(s => s.name);
      }
    } catch {
      // fall through
    }
  }

  return str
    .split(";")
    .map(chunk => chunk.trim())
    .filter(Boolean)
    .map(chunk => {
      const parts = chunk.split("|").map(part => part.trim());
      const [name, price, required, rawMode, rawShipAmt] = parts;
      const shippingMode = normalizeSizeShippingMode(rawMode);
      const shippingAmount =
        shippingMode === "paid"
          ? parseNum(rawShipAmt, 0)
          : shippingMode === "free"
            ? 0
            : null;

      return {
        name: name || "",
        price: parseNum(price, 0),
        required: parseBool(required, false),
        shippingMode,
        shippingAmount
      };
    })
    .filter(s => s.name);
}

function parseCustomOptionsCell(raw) {
  const str = String(raw ?? "").trim();
  if (!str) return [];

  if (str.startsWith("[")) {
    try {
      const parsed = JSON.parse(str);
      if (Array.isArray(parsed)) {
        return parsed
          .map(opt => {
            const type = String(opt?.type || "text").trim().toLowerCase();
            const item = {
              type,
              label: String(opt?.label || "").trim(),
              price: parseNum(opt?.price, 0),
              required: parseBool(opt?.required, false)
            };
            if (type === "dropdown") {
              item.choices = Array.isArray(opt?.choices)
                ? opt.choices
                    .map(ch => ({
                      name: String(ch?.name || "").trim(),
                      price: parseNum(ch?.price, 0)
                    }))
                    .filter(ch => ch.name)
                : [];
            }
            return item;
          })
          .filter(o => o.label);
      }
    } catch {
      // fall through
    }
  }

  return str
    .split(";")
    .map(chunk => chunk.trim())
    .filter(Boolean)
    .map(chunk => {
      const parts = chunk.split("|").map(part => part.trim());
      const [rawType, label, price, required, rawChoices] = parts;
      const type = String(rawType || "text").trim().toLowerCase();
      const option = {
        type,
        label: label || "",
        price: parseNum(price, 0),
        required: parseBool(required, false)
      };

      if (type === "dropdown") {
        const choices = [];
        if (rawChoices) {
          rawChoices
            .split(",")
            .map(c => c.trim())
            .filter(Boolean)
            .forEach(entry => {
              const lastColon = entry.lastIndexOf(":");
              if (lastColon > 0) {
                const choiceName = entry.slice(0, lastColon).trim();
                const choicePrice = parseNum(entry.slice(lastColon + 1), 0);
                if (choiceName) {
                  choices.push({ name: choiceName, price: choicePrice });
                }
              } else {
                choices.push({ name: entry, price: 0 });
              }
            });
        }
        option.choices = choices;
      }

      return option;
    })
    .filter(o => o.label);
}

/* ==================================================
   WORKBOOK BUILDER (EXPORT + TEMPLATE)
================================================== */

function autoFitWorksheet(ws, rows, columns) {
  const widths = columns.map(col => {
    let maxLen = col.length + 2;
    rows.forEach(row => {
      const val = String(row[col] ?? "");
      const firstLine = val.split("\n")[0];
      if (firstLine.length + 2 > maxLen) {
        maxLen = firstLine.length + 2;
      }
    });
    return { wch: Math.min(Math.max(maxLen, 12), 46) };
  });
  ws["!cols"] = widths;
}

function downloadWorkbook(rows, filename) {
  if (!window.XLSX) {
    showStatus("Excel library failed to load. Please refresh the page.", "error");
    return;
  }

  const wsProducts = window.XLSX.utils.json_to_sheet(rows, {
    header: EXCEL_COLUMNS
  });
  autoFitWorksheet(wsProducts, rows, EXCEL_COLUMNS);

  const wsGuide = window.XLSX.utils.json_to_sheet(FORMAT_GUIDE_ROWS);
  wsGuide["!cols"] = [
    { wch: 24 },
    { wch: 10 },
    { wch: 46 },
    { wch: 64 }
  ];

  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, wsProducts, "Products");
  window.XLSX.utils.book_append_sheet(wb, wsGuide, "Format Guide");

  window.XLSX.writeFile(wb, filename);
}

/* ==================================================
   LOAD CATALOG FROM D1
================================================== */

async function loadCatalog() {
  if (exportTableBody) {
    exportTableBody.innerHTML = `<tr><td colspan="6" class="ex-empty">Loading products, categories, and tags...</td></tr>`;
  }

  try {
    const [prodSnap, catSnap, tagSnap] = await Promise.all([
      getDocs(collection(db, "products")),
      getDocs(collection(db, "categories")),
      getDocs(collection(db, "tags"))
    ]);

    allCategories = [];
    categoriesById = new Map();
    catSnap.forEach(d => {
      const cat = { id: d.id, ...d.data() };
      allCategories.push(cat);
      categoriesById.set(d.id, cat);
    });
    allCategories.sort((a, b) => (a.order || 0) - (b.order || 0));

    allTags = [];
    tagsBySlug = new Map();
    tagSnap.forEach(d => {
      const tag = { id: d.id, ...d.data() };
      allTags.push(tag);
      const s = slugify(tag.slug || tag.name);
      if (s) tagsBySlug.set(s, tag);
    });
    allTags.sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));

    allProducts = [];
    productsById = new Map();
    prodSnap.forEach(d => {
      const prod = { id: d.id, ...d.data() };
      allProducts.push(prod);
      productsById.set(d.id, prod);
    });
    allProducts.sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));

    // Prune any selected IDs that no longer exist
    for (const id of Array.from(selectedExportIds)) {
      if (!productsById.has(id)) selectedExportIds.delete(id);
    }

    populateExportFilters();
    renderExportTable();
    updateCatalogCounts();

    // If an Excel file is already loaded in Import preview, re-evaluate Create vs Update & auto-create badges
    if (parsedImportRows.length > 0) {
      recalculateImportRowActions();
      renderImportPreview();
    }
  } catch (err) {
    console.error("Failed to load catalog:", err);
    showStatus(`Could not load catalog data: ${escapeHtml(err.message || err)}`, "error");
    if (exportTableBody) {
      exportTableBody.innerHTML = `<tr><td colspan="6" class="ex-empty">Failed to load products. Click Refresh to try again.</td></tr>`;
    }
  }
}

function updateCatalogCounts() {
  const total = allProducts.length;
  if (quickAllCount) quickAllCount.textContent = String(total);
  if (tabExportCount) tabExportCount.textContent = String(total);
  if (btnDownloadAllCount) btnDownloadAllCount.textContent = String(total);
  if (btnQuickExportAll) btnQuickExportAll.disabled = total === 0;
  if (btnDownloadAll) btnDownloadAll.disabled = total === 0;
}

function populateExportFilters() {
  const prevCat = exportCategoryFilter?.value || "";
  const prevSub = exportSubCategoryFilter?.value || "";
  const prevTag = exportTagFilter?.value || "";

  if (exportCategoryFilter) {
    const mainCats = allCategories.filter(c => !c.parentId);
    exportCategoryFilter.innerHTML =
      `<option value="">All Categories</option>` +
      mainCats
        .map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name || "Untitled")}</option>`)
        .join("");
    exportCategoryFilter.value = mainCats.some(c => c.id === prevCat) ? prevCat : "";
  }

  populateSubCategoryFilter(prevSub);

  if (exportTagFilter) {
    exportTagFilter.innerHTML =
      `<option value="">All Tags</option>` +
      allTags
        .map(t => {
          const slug = slugify(t.slug || t.name);
          return `<option value="${escapeHtml(slug)}">${escapeHtml(t.name || slug)}</option>`;
        })
        .join("");
    exportTagFilter.value = allTags.some(t => slugify(t.slug || t.name) === prevTag) ? prevTag : "";
  }
}

function populateSubCategoryFilter(preferredValue = "") {
  if (!exportSubCategoryFilter) return;
  const selectedCatId = exportCategoryFilter?.value || "";
  const subs = allCategories.filter(c =>
    selectedCatId ? c.parentId === selectedCatId : Boolean(c.parentId)
  );

  exportSubCategoryFilter.innerHTML =
    `<option value="">All Subcategories</option>` +
    subs
      .map(c => {
        const parentName = !selectedCatId && c.parentId ? categoriesById.get(c.parentId)?.name : "";
        const label = parentName ? `${parentName} › ${c.name}` : c.name;
        return `<option value="${escapeHtml(c.id)}">${escapeHtml(label || "Untitled")}</option>`;
      })
      .join("");

  exportSubCategoryFilter.value = subs.some(s => s.id === preferredValue) ? preferredValue : "";
}

function getFilteredExportProducts() {
  const q = (exportSearch?.value || "").trim().toLowerCase();
  const catId = exportCategoryFilter?.value || "";
  const subCatId = exportSubCategoryFilter?.value || "";
  const tagSlug = exportTagFilter?.value || "";
  const stockMode = exportStockFilter?.value || "";

  return allProducts.filter(p => {
    if (catId && p.categoryId !== catId) return false;
    if (subCatId && p.subCategoryId !== subCatId) return false;

    if (tagSlug) {
      const pTags = (Array.isArray(p.tags) ? p.tags : []).map(slugify);
      if (!pTags.includes(tagSlug)) return false;
    }

    if (stockMode === "in" && p.inStock === false) return false;
    if (stockMode === "out" && p.inStock !== false) return false;

    if (q) {
      const catName = categoriesById.get(p.categoryId)?.name || "";
      const subName = categoriesById.get(p.subCategoryId)?.name || "";
      const tagText = (Array.isArray(p.tags) ? p.tags : [])
        .map(t => tagsBySlug.get(slugify(t))?.name || t)
        .join(" ");
      const haystack = `${p.name || ""} ${p.id || ""} ${catName} ${subName} ${tagText}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    return true;
  });
}

function renderExportTable() {
  const filtered = getFilteredExportProducts();

  if (exportFilteredCount) exportFilteredCount.textContent = String(filtered.length);
  updateExportSelectionUI(filtered);

  if (filtered.length === 0) {
    exportTableBody.innerHTML = `<tr><td colspan="6" class="ex-empty">No products match the current filters.</td></tr>`;
    return;
  }

  exportTableBody.innerHTML = filtered
    .map(p => {
      const checked = selectedExportIds.has(p.id);
      const thumb = Array.isArray(p.images) && p.images[0] ? p.images[0] : "";
      const catName = categoriesById.get(p.categoryId)?.name || "—";
      const subName = categoriesById.get(p.subCategoryId)?.name || "";
      const salePrice = parseNum(p.salePrice, parseNum(p.basePrice, 0));
      const basePrice = parseNum(p.basePrice, salePrice);
      const showStrike = basePrice > salePrice;

      const tagsList = (Array.isArray(p.tags) ? p.tags : [])
        .map(t => tagsBySlug.get(slugify(t))?.name || t)
        .filter(Boolean);

      const imgCount = Array.isArray(p.images) ? p.images.filter(Boolean).length : 0;
      const colorCount = Array.isArray(p.variants?.colors) ? p.variants.colors.length : 0;
      const sizeCount = Array.isArray(p.variants?.sizes) ? p.variants.sizes.length : 0;
      const optCount = Array.isArray(p.customOptions) ? p.customOptions.length : 0;
      const relCount = Array.isArray(p.relatedDesigns) ? p.relatedDesigns.length : 0;
      const shipLabel =
        p.shipping?.type === "paid"
          ? `Ship ₹${parseNum(p.shipping?.amount, 0)}`
          : "Free Ship";

      return `
        <tr class="${checked ? "is-selected" : ""}">
          <td>
            <input
              type="checkbox"
              class="ex-check export-row-check"
              data-id="${escapeHtml(p.id)}"
              ${checked ? "checked" : ""}
              aria-label="Select ${escapeHtml(p.name || "product")}"
            >
          </td>
          <td>
            <div class="ex-prod-cell">
              ${
                thumb
                  ? `<img class="ex-thumb" src="${escapeHtml(thumb)}" alt="" loading="lazy">`
                  : `<div class="ex-thumb-placeholder">No Img</div>`
              }
              <div>
                <div class="ex-prod-name">${escapeHtml(p.name || "Untitled Product")}</div>
                <div class="ex-prod-id">${escapeHtml(p.id)}</div>
              </div>
            </div>
          </td>
          <td>
            <div class="ex-meta-line">${escapeHtml(catName)}</div>
            ${subName ? `<div class="ex-meta-sub">&rsaquo; ${escapeHtml(subName)}</div>` : ""}
          </td>
          <td>
            <div>
              <span class="ex-price-main">₹${salePrice}</span>
              ${showStrike ? `<span class="ex-price-strike">₹${basePrice}</span>` : ""}
            </div>
            <div class="ex-meta-sub">${escapeHtml(shipLabel)}</div>
          </td>
          <td>
            <div class="ex-badge-row">
              <span class="ex-badge ${p.inStock === false ? "ex-badge-red" : "ex-badge-green"}">
                ${p.inStock === false ? "Out of Stock" : "In Stock"}
              </span>
              ${p.isBestseller ? `<span class="ex-badge ex-badge-amber">Bestseller</span>` : ""}
              ${tagsList
                .slice(0, 3)
                .map(t => `<span class="ex-badge ex-badge-purple">${escapeHtml(t)}</span>`)
                .join("")}
              ${
                tagsList.length > 3
                  ? `<span class="ex-badge">+${tagsList.length - 3} tags</span>`
                  : ""
              }
            </div>
          </td>
          <td>
            <div class="ex-badge-row">
              <span class="ex-badge">${imgCount} imgs</span>
              <span class="ex-badge">${colorCount} colors</span>
              <span class="ex-badge">${sizeCount} sizes</span>
              <span class="ex-badge">${optCount} options</span>
              ${relCount > 0 ? `<span class="ex-badge ex-badge-blue">${relCount} related</span>` : ""}
            </div>
          </td>
        </tr>
      `;
    })
    .join("");
}

function updateExportSelectionUI(filtered = getFilteredExportProducts()) {
  const count = selectedExportIds.size;
  if (exportSelectedCount) exportSelectedCount.textContent = String(count);
  if (btnDownloadSelectedCount) btnDownloadSelectedCount.textContent = String(count);
  if (btnDownloadSelected) btnDownloadSelected.disabled = count === 0;

  if (checkAllExportVisible) {
    if (filtered.length === 0) {
      checkAllExportVisible.checked = false;
      checkAllExportVisible.indeterminate = false;
    } else {
      const selectedVisible = filtered.filter(p => selectedExportIds.has(p.id)).length;
      checkAllExportVisible.checked = selectedVisible === filtered.length;
      checkAllExportVisible.indeterminate =
        selectedVisible > 0 && selectedVisible < filtered.length;
    }
  }
}

/* ==================================================
   EXPORT HANDLERS (TEMPLATE / ALL / SELECTED)
================================================== */

function handleDownloadTemplate() {
  const sampleRows = [
    {
      productId: "",
      name: "Royal Acrylic Name Plate (Sample)",
      description: "Weatherproof 3D acrylic name plate with golden mirror letters and easy wall mount.",
      basePrice: 2499,
      salePrice: 1499,
      inStock: true,
      isBestseller: true,
      category: "Name Plates",
      subCategory: "Acrylic Name Plate",
      tags: "FOR HOME, LED, Bestseller",
      images: "https://example.com/plate-front.jpg, https://example.com/plate-side.jpg",
      colors: "Black Gold|0|true; White Rose Gold|200|true",
      sizes: "12x6 in|0|true|common|; 18x12 in|500|true|paid|150; 24x12 in|900|true|free|0",
      customOptions:
        "text|House Name & Number|0|true; image|Upload Logo (Optional)|100|false; dropdown|Choose Font|0|true|Classic:0,Modern 3D:200,Royal Calligraphy:300",
      shippingType: "free",
      shippingAmount: 0,
      allowOnline: true,
      onlineDiscountType: "percent",
      onlineDiscountValue: 5,
      allowCOD: true,
      codDiscountType: "none",
      codDiscountValue: 0,
      allowAdvance: true,
      advanceType: "percent",
      advanceValue: 25,
      advanceDiscountType: "none",
      advanceDiscountValue: 0,
      relatedDesigns: ""
    }
  ];

  downloadWorkbook(sampleRows, "products-full-template.xlsx");
  showStatus(
    "Downloaded <strong>products-full-template.xlsx</strong> with all 28 product columns and a Format Guide sheet.",
    "success"
  );
}

function handleExportAll() {
  if (allProducts.length === 0) {
    showStatus("There are no products to export yet.", "info");
    return;
  }
  const rows = allProducts.map(productToExcelRow);
  const filename = `products-all-${formatDateStamp()}.xlsx`;
  downloadWorkbook(rows, filename);
  showStatus(
    `Exported all <strong>${rows.length}</strong> product${rows.length === 1 ? "" : "s"} to <strong>${escapeHtml(filename)}</strong>.`,
    "success"
  );
}

function handleExportSelected() {
  const chosen = allProducts.filter(p => selectedExportIds.has(p.id));
  if (chosen.length === 0) {
    showStatus("Please select at least one product to download.", "info");
    return;
  }
  const rows = chosen.map(productToExcelRow);
  const filename = `products-selected-${chosen.length}-${formatDateStamp()}.xlsx`;
  downloadWorkbook(rows, filename);
  showStatus(
    `Exported <strong>${rows.length}</strong> selected product${rows.length === 1 ? "" : "s"} to <strong>${escapeHtml(filename)}</strong>.`,
    "success"
  );
}

/* ==================================================
   IMPORT: PARSE FILE -> PREVIEW ROWS
================================================== */

function parseExcelRowEntry(rawRow, rowNumber) {
  const norm = buildNormalizedRow(rawRow);

  const productId = String(getCell(norm, ["productId", "id", "product_id"])).trim();
  const name = String(getCell(norm, ["name", "productName", "title"])).trim();
  const description = String(getCell(norm, ["description", "desc"])).trim();

  const rawBasePrice = getCell(norm, ["basePrice", "price", "mrp", "regularPrice"]);
  const rawSalePrice = getCell(norm, ["salePrice", "sellingPrice", "discountPrice"]);
  const basePrice = parseNum(rawBasePrice, NaN);
  const salePrice = rawSalePrice !== "" ? parseNum(rawSalePrice, basePrice) : basePrice;

  const inStock = parseBool(getCell(norm, ["inStock", "stock", "available"]), true);
  const isBestseller = parseBool(
    getCell(norm, ["isBestseller", "bestseller", "bestSeller"]),
    false
  );

  const category = String(getCell(norm, ["category", "categoryName", "mainCategory"])).trim();
  const subCategory = String(
    getCell(norm, ["subCategory", "subcategoryName", "sub_category"])
  ).trim();

  const tagsRaw = getCell(norm, ["tags", "tag", "productTags", "tagNames", "labels"]);
  const tagsList = splitList(tagsRaw, /[\n,;|]+/)
    .map(t => t.replace(/^#+/, "").trim())
    .filter(Boolean);

  const imagesRaw = getCell(norm, ["images", "image", "imageUrls", "photos"]);
  const images = splitList(imagesRaw, /[\n,]+/);

  const colors = parseColorsCell(getCell(norm, ["colors", "color", "colorVariants"]));
  const sizes = parseSizesCell(getCell(norm, ["sizes", "size", "sizeVariants"]));
  const customOptions = parseCustomOptionsCell(
    getCell(norm, ["customOptions", "customOption", "options"])
  );

  const shippingType = normalizeShippingType(
    getCell(norm, ["shippingType", "shipping_type", "shippingMode"])
  );
  const shippingAmount =
    shippingType === "paid"
      ? parseNum(getCell(norm, ["shippingAmount", "shipping_amount", "shippingFee"]), 0)
      : 0;

  const allowOnline = parseBool(
    getCell(norm, ["allowOnline", "onlineEnabled", "online"]),
    true
  );
  const onlineDiscountType = normalizeDiscountType(
    getCell(norm, ["onlineDiscountType", "online_discount_type"])
  );
  const onlineDiscountValue = parseNum(
    getCell(norm, ["onlineDiscountValue", "online_discount_value"]),
    0
  );

  const allowCOD = parseBool(getCell(norm, ["allowCOD", "codEnabled", "cod"]), false);
  const codDiscountType = normalizeDiscountType(
    getCell(norm, ["codDiscountType", "cod_discount_type"])
  );
  const codDiscountValue = parseNum(
    getCell(norm, ["codDiscountValue", "cod_discount_value"]),
    0
  );

  const allowAdvance = parseBool(
    getCell(norm, ["allowAdvance", "advanceEnabled", "advance"]),
    false
  );
  const advanceType = normalizeAdvanceType(
    getCell(norm, ["advanceType", "advance_type"])
  );
  const advanceValue = parseNum(
    getCell(norm, ["advanceValue", "advance_value"]),
    0
  );
  const advanceDiscountType = normalizeDiscountType(
    getCell(norm, ["advanceDiscountType", "advance_discount_type"])
  );
  const advanceDiscountValue = parseNum(
    getCell(norm, ["advanceDiscountValue", "advance_discount_value"]),
    0
  );

  const relatedDesignsRaw = splitList(
    getCell(norm, ["relatedDesigns", "relatedProducts", "related"]),
    /[\n,;]+/
  );

  const errors = [];
  if (!name) errors.push("Missing product name");
  if (!Number.isFinite(basePrice) || basePrice < 0) errors.push("Invalid basePrice");

  const valid = errors.length === 0;

  return {
    rowNumber,
    selected: valid,
    valid,
    errors,
    importState: "pending", // pending | saved | error
    importNote: "",
    action: "create", // recalculated based on mode + existing catalog
    data: {
      productId,
      name,
      description,
      basePrice: Number.isFinite(basePrice) ? basePrice : 0,
      salePrice: Number.isFinite(salePrice) ? salePrice : Number.isFinite(basePrice) ? basePrice : 0,
      inStock,
      isBestseller,
      category,
      subCategory,
      tagsList,
      images,
      colors,
      sizes,
      customOptions,
      shipping: {
        type: shippingType,
        amount: shippingAmount
      },
      paymentSettings: {
        online: {
          enabled: allowOnline,
          discountType: onlineDiscountType,
          discountValue: onlineDiscountValue
        },
        cod: {
          enabled: allowCOD,
          discountType: codDiscountType,
          discountValue: codDiscountValue
        },
        advance: {
          enabled: allowAdvance,
          discountType: advanceDiscountType,
          discountValue: advanceDiscountValue,
          type: advanceType,
          value: advanceValue
        }
      },
      relatedDesignsRaw
    }
  };
}

function isCompletelyEmptyRawRow(rawRow) {
  return Object.values(rawRow || {}).every(v => String(v ?? "").trim() === "");
}

function recalculateImportRowActions() {
  const mode = importModeSelect?.value || "upsert";
  parsedImportRows.forEach(entry => {
    if (!entry.valid) {
      entry.action = "invalid";
      return;
    }
    const id = entry.data.productId;
    if (mode === "upsert" && id && productsById.has(id)) {
      entry.action = "update";
    } else {
      entry.action = "create";
    }
  });
}

function findCategoryInCache(name, parentId = null) {
  const target = String(name || "").trim().toLowerCase();
  if (!target) return null;
  return (
    allCategories.find(
      c =>
        String(c.name || "").trim().toLowerCase() === target &&
        (c.parentId || null) === (parentId || null)
    ) || null
  );
}

function isBestsellerTagVariant(raw) {
  const norm = String(raw || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return (
    norm === "bestseller" ||
    norm === "bestsellers" ||
    norm === "besseller" ||
    norm === "bessellers"
  );
}

function findDefaultBestsellerTag() {
  return (
    allTags.find(t => isBestsellerTagVariant(t.slug) || isBestsellerTagVariant(t.name)) ||
    null
  );
}

function findTagInCache(rawName) {
  const cleaned = String(rawName || "").replace(/^#+/, "").trim();
  const slug = slugify(cleaned);
  const lower = cleaned.toLowerCase();
  if (!slug && !lower) return null;
  if (isBestsellerTagVariant(cleaned) || isBestsellerTagVariant(slug)) {
    const defaultBestseller = findDefaultBestsellerTag();
    if (defaultBestseller) return defaultBestseller;
  }
  if (slug && tagsBySlug.has(slug)) return tagsBySlug.get(slug);
  return (
    allTags.find(t => {
      const tName = String(t.name || "").trim().toLowerCase();
      const tSlug = String(t.slug || "").trim().toLowerCase();
      return (
        tName === lower ||
        tSlug === lower ||
        (slug && slugify(t.slug || t.name) === slug) ||
        t.id === cleaned
      );
    }) || null
  );
}

function computeMissingTaxonomyForSelected() {
  const newCategories = new Map(); // lower -> displayName
  const newSubCategories = new Map(); // "catLower::subLower" -> "Cat › Sub"
  const newTags = new Map(); // slug -> displayName

  parsedImportRows.forEach(entry => {
    if (!entry.valid || !entry.selected) return;
    const { category, subCategory, tagsList } = entry.data;

    let effectiveParentCatName = category;
    let existingMainCat = null;

    if (category) {
      existingMainCat = findCategoryInCache(category, null);
      if (!existingMainCat) {
        const key = category.toLowerCase();
        if (!newCategories.has(key)) newCategories.set(key, category);
      }
    } else if (subCategory) {
      // If subCategory is provided without main category, it will be created as main category
      effectiveParentCatName = subCategory;
      existingMainCat = findCategoryInCache(subCategory, null);
      if (!existingMainCat) {
        const key = subCategory.toLowerCase();
        if (!newCategories.has(key)) newCategories.set(key, subCategory);
      }
    }

    if (category && subCategory) {
      const existingSub = existingMainCat
        ? findCategoryInCache(subCategory, existingMainCat.id)
        : null;
      if (!existingSub) {
        const key = `${effectiveParentCatName.toLowerCase()}::${subCategory.toLowerCase()}`;
        if (!newSubCategories.has(key)) {
          newSubCategories.set(key, `${effectiveParentCatName} › ${subCategory}`);
        }
      }
    }

    tagsList.forEach(rawTag => {
      const slug = slugify(rawTag);
      if (!slug) return;
      if (!findTagInCache(rawTag) && !newTags.has(slug)) {
        newTags.set(slug, rawTag);
      }
    });
  });

  return {
    categories: Array.from(newCategories.values()),
    subCategories: Array.from(newSubCategories.values()),
    tags: Array.from(newTags.values())
  };
}

function handleExcelFileSelected(file) {
  if (!file) return;
  if (!window.XLSX) {
    showStatus("Excel library is not loaded. Please reload the page.", "error");
    return;
  }

  hideStatus();

  const reader = new FileReader();
  reader.onload = evt => {
    try {
      const bytes = new Uint8Array(evt.target.result);
      const workbook = window.XLSX.read(bytes, { type: "array" });
      if (!workbook.SheetNames.length) {
        showStatus("This Excel workbook has no sheets.", "error");
        return;
      }

      // Prefer a sheet named "Products" (case-insensitive), otherwise use the first sheet
      const targetSheetName =
        workbook.SheetNames.find(n => n.toLowerCase() === "products") ||
        workbook.SheetNames[0];
      const sheet = workbook.Sheets[targetSheetName];
      const rawRows = window.XLSX.utils.sheet_to_json(sheet, { defval: "" });

      const nonEmptyRows = [];
      rawRows.forEach((raw, idx) => {
        if (!isCompletelyEmptyRawRow(raw)) {
          nonEmptyRows.push(parseExcelRowEntry(raw, idx + 2));
        }
      });

      if (nonEmptyRows.length === 0) {
        showStatus("No product rows were found in the uploaded file.", "error");
        return;
      }

      parsedImportRows = nonEmptyRows;
      recalculateImportRowActions();

      if (uploadedFileMeta) {
        uploadedFileMeta.innerHTML = `Loaded <strong>${escapeHtml(file.name)}</strong> (sheet: <strong>${escapeHtml(targetSheetName)}</strong>) &bull; ${nonEmptyRows.length} product row${nonEmptyRows.length === 1 ? "" : "s"} ready.`;
      }

      importPreviewSection?.classList.remove("hidden");
      importProgressWrap?.classList.add("hidden");
      if (tabImportCount) tabImportCount.textContent = String(parsedImportRows.length);

      renderImportPreview();
      switchTab("import");

      const validCount = parsedImportRows.filter(r => r.valid).length;
      const invalidCount = parsedImportRows.length - validCount;
      showStatus(
        `Parsed <strong>${parsedImportRows.length}</strong> row${parsedImportRows.length === 1 ? "" : "s"} from <strong>${escapeHtml(file.name)}</strong> (${validCount} valid${invalidCount > 0 ? `, ${invalidCount} need attention` : ""}). Select the rows you want and click Upload.`,
        invalidCount > 0 ? "info" : "success"
      );
    } catch (err) {
      console.error("Excel parse error:", err);
      showStatus(`Failed to read Excel file: ${escapeHtml(err.message || err)}`, "error");
    }
  };

  reader.onerror = () => {
    showStatus("Could not read the selected file. Please try again.", "error");
  };

  reader.readAsArrayBuffer(file);
}

function renderImportPreview() {
  const total = parsedImportRows.length;
  const validRows = parsedImportRows.filter(r => r.valid);
  const selectedRows = parsedImportRows.filter(r => r.valid && r.selected);
  const createCount = selectedRows.filter(r => r.action === "create").length;
  const updateCount = selectedRows.filter(r => r.action === "update").length;

  if (statTotalRows) statTotalRows.textContent = String(total);
  if (statSelectedRows) statSelectedRows.textContent = String(selectedRows.length);
  if (statCreateRows) statCreateRows.textContent = String(createCount);
  if (statUpdateRows) statUpdateRows.textContent = String(updateCount);
  if (tabImportCount) tabImportCount.textContent = String(total);

  if (btnUploadSelectedCount) btnUploadSelectedCount.textContent = String(selectedRows.length);
  if (btnUploadAllCount) btnUploadAllCount.textContent = String(validRows.length);
  if (btnUploadSelected) btnUploadSelected.disabled = isUploading || selectedRows.length === 0;
  if (btnUploadAll) btnUploadAll.disabled = isUploading || validRows.length === 0;

  if (checkAllImportRows) {
    if (validRows.length === 0) {
      checkAllImportRows.checked = false;
      checkAllImportRows.indeterminate = false;
    } else {
      checkAllImportRows.checked = selectedRows.length === validRows.length;
      checkAllImportRows.indeterminate =
        selectedRows.length > 0 && selectedRows.length < validRows.length;
    }
  }

  // Render auto-create taxonomy summary
  const missing = computeMissingTaxonomyForSelected();
  const hasMissing =
    missing.categories.length > 0 ||
    missing.subCategories.length > 0 ||
    missing.tags.length > 0;

  if (autoCreatePreview) {
    if (!hasMissing) {
      autoCreatePreview.classList.add("hidden");
      autoCreatePreview.innerHTML = "";
    } else {
      autoCreatePreview.classList.remove("hidden");
      let html = `<div class="ex-autocreate-title">Will Auto-Create Missing Items on Upload:</div>`;
      if (missing.categories.length > 0) {
        html += `<div class="ex-autocreate-group"><span class="ex-autocreate-label">New Categories (${missing.categories.length}):</span>${missing.categories
          .map(c => `<span class="ex-badge ex-badge-purple">+ ${escapeHtml(c)}</span>`)
          .join("")}</div>`;
      }
      if (missing.subCategories.length > 0) {
        html += `<div class="ex-autocreate-group"><span class="ex-autocreate-label">New Subcategories (${missing.subCategories.length}):</span>${missing.subCategories
          .map(s => `<span class="ex-badge ex-badge-blue">+ ${escapeHtml(s)}</span>`)
          .join("")}</div>`;
      }
      if (missing.tags.length > 0) {
        html += `<div class="ex-autocreate-group"><span class="ex-autocreate-label">New Tags (${missing.tags.length}):</span>${missing.tags
          .map(t => `<span class="ex-badge ex-badge-green">+ ${escapeHtml(t)}</span>`)
          .join("")}</div>`;
      }
      autoCreatePreview.innerHTML = html;
    }
  }

  // Render rows table
  importTableBody.innerHTML = parsedImportRows
    .map((entry, idx) => {
      const d = entry.data;
      const catMissing = d.category && !findCategoryInCache(d.category, null);
      const existingParent = d.category ? findCategoryInCache(d.category, null) : null;
      const subMissing =
        d.subCategory &&
        (d.category
          ? !existingParent || !findCategoryInCache(d.subCategory, existingParent.id)
          : !findCategoryInCache(d.subCategory, null));

      const actionBadge = !entry.valid
        ? `<span class="ex-badge ex-badge-red">Invalid</span>`
        : entry.action === "update"
          ? `<span class="ex-badge ex-badge-amber">Update</span>`
          : `<span class="ex-badge ex-badge-blue">Create</span>`;

      let statusHtml = "";
      if (!entry.valid) {
        statusHtml = `<span class="ex-badge ex-badge-red">${escapeHtml(entry.errors.join(", "))}</span>`;
      } else if (entry.importState === "saved") {
        statusHtml = `<span class="ex-badge ex-badge-green">${escapeHtml(entry.importNote || "Saved")}</span>`;
      } else if (entry.importState === "error") {
        statusHtml = `<span class="ex-badge ex-badge-red">${escapeHtml(entry.importNote || "Failed")}</span>`;
      } else {
        statusHtml = `<span class="ex-badge">Ready</span>`;
      }

      const tagBadges = d.tagsList.length
        ? d.tagsList
            .map(t => {
              const isNew = !findTagInCache(t);
              return `<span class="ex-badge ${isNew ? "ex-badge-green" : "ex-badge-purple"}">${isNew ? "+ " : ""}${escapeHtml(t)}</span>`;
            })
            .join("")
        : `<span class="ex-meta-sub">—</span>`;

      const rowClass = !entry.valid
        ? "is-invalid"
        : entry.selected
          ? "is-selected"
          : "";

      return `
        <tr class="${rowClass}">
          <td>
            <input
              type="checkbox"
              class="ex-check import-row-check"
              data-idx="${idx}"
              ${entry.selected ? "checked" : ""}
              ${!entry.valid || isUploading ? "disabled" : ""}
              aria-label="Select row ${entry.rowNumber}"
            >
          </td>
          <td>${entry.rowNumber}</td>
          <td>${actionBadge}</td>
          <td>
            <div class="ex-prod-name">${escapeHtml(d.name || "(Missing Name)")}</div>
            ${d.productId ? `<div class="ex-prod-id">ID: ${escapeHtml(d.productId)}</div>` : ""}
          </td>
          <td>
            <div class="ex-badge-row">
              ${
                d.category
                  ? `<span class="ex-badge ${catMissing ? "ex-badge-purple" : ""}">${catMissing ? "+ " : ""}${escapeHtml(d.category)}</span>`
                  : `<span class="ex-meta-sub">—</span>`
              }
              ${
                d.subCategory
                  ? `<span class="ex-badge ${subMissing ? "ex-badge-blue" : ""}">${subMissing ? "+ " : ""}&rsaquo; ${escapeHtml(d.subCategory)}</span>`
                  : ""
              }
            </div>
          </td>
          <td>
            <div class="ex-badge-row">${tagBadges}</div>
          </td>
          <td>
            <div>
              <span class="ex-price-main">₹${d.salePrice}</span>
              ${d.basePrice > d.salePrice ? `<span class="ex-price-strike">₹${d.basePrice}</span>` : ""}
            </div>
            <div class="ex-meta-sub">
              ${d.images.length} img &bull; ${d.colors.length} col &bull; ${d.sizes.length} sz &bull; ${d.customOptions.length} opt
            </div>
          </td>
          <td>${statusHtml}</td>
        </tr>
      `;
    })
    .join("");
}

/* ==================================================
   AUTO-CREATE CATEGORY / SUBCATEGORY / TAG HELPERS
================================================== */

async function ensureCategory(name, parentId, counters) {
  const cleanName = String(name || "").trim();
  if (!cleanName) return null;

  const existing = findCategoryInCache(cleanName, parentId || null);
  if (existing) return existing.id;

  const newOrder = Date.now() + allCategories.length;
  const createdRef = await addDoc(collection(db, "categories"), {
    name: cleanName,
    parentId: parentId || null,
    order: newOrder
  });

  const newCat = {
    id: createdRef.id,
    name: cleanName,
    parentId: parentId || null,
    order: newOrder
  };
  allCategories.push(newCat);
  categoriesById.set(newCat.id, newCat);

  if (parentId) {
    counters.createdSubCategories += 1;
  } else {
    counters.createdCategories += 1;
  }

  return newCat.id;
}

async function refreshTaxonomyCaches() {
  try {
    const [catSnap, tagSnap] = await Promise.all([
      getDocs(collection(db, "categories")),
      getDocs(collection(db, "tags"))
    ]);

    allCategories = [];
    categoriesById = new Map();
    catSnap.forEach(d => {
      const cat = { id: d.id, ...d.data() };
      allCategories.push(cat);
      categoriesById.set(d.id, cat);
    });

    allTags = [];
    tagsBySlug = new Map();
    tagSnap.forEach(d => {
      const tag = { id: d.id, ...d.data() };
      allTags.push(tag);
      const s = slugify(tag.slug || tag.name);
      if (s) tagsBySlug.set(s, tag);
    });
  } catch (err) {
    console.warn("Could not refresh categories/tags before import:", err);
  }
}

async function ensureTag(rawTag, counters) {
  let cleanName = String(rawTag || "").replace(/^#+/, "").trim();
  let slug = slugify(cleanName);
  if (!slug) return null;

  const existing = findTagInCache(cleanName);
  if (existing) {
    return existing.slug || slugify(existing.name);
  }

  if (isBestsellerTagVariant(cleanName) || isBestsellerTagVariant(slug)) {
    cleanName = "Bestseller";
    slug = "bestseller";
  }

  const maxOrder = allTags.reduce((max, t) => {
    const n = Number(t.order);
    return Number.isFinite(n) ? Math.max(max, n) : max;
  }, -1);

  const createdRef = await addDoc(collection(db, "tags"), {
    name: cleanName,
    slug,
    order: maxOrder + 1,
    createdAt: Date.now()
  });

  const newTag = {
    id: createdRef.id,
    name: cleanName,
    slug,
    order: maxOrder + 1,
    createdAt: Date.now()
  };
  allTags.push(newTag);
  tagsBySlug.set(slug, newTag);
  counters.createdTags += 1;

  return slug;
}

/* ==================================================
   IMPORT EXECUTION (ALL OR SELECTED ROWS)
================================================== */

function waitForNextFrame() {
  return new Promise(resolve => requestAnimationFrame(() => resolve()));
}

function updateUploadModalCounters(counters) {
  if (!counters) return;
  const taxonomyAdded =
    (counters.createdCategories || 0) +
    (counters.createdSubCategories || 0) +
    (counters.createdTags || 0);
  if (uploadModalCreated) uploadModalCreated.textContent = String(counters.createdProducts || 0);
  if (uploadModalUpdated) uploadModalUpdated.textContent = String(counters.updatedProducts || 0);
  if (uploadModalTaxonomy) uploadModalTaxonomy.textContent = String(taxonomyAdded);
  if (uploadModalErrors) uploadModalErrors.textContent = String(counters.errors || 0);
}

function openUploadModal(totalSteps) {
  if (!uploadProgressModal) return;
  uploadProgressModal.classList.remove("hidden");
  uploadModalIcon?.classList.remove("is-complete", "is-warning");
  uploadModalSpinner?.classList.remove("hidden");
  uploadModalCheck?.classList.add("hidden");
  uploadModalBar?.classList.remove("is-complete");
  btnCloseUploadModal?.classList.add("hidden");
  if (uploadModalTitle) uploadModalTitle.textContent = "Uploading Products...";
  if (uploadModalSubtitle) uploadModalSubtitle.textContent = "Starting Excel import...";
  if (uploadModalPct) uploadModalPct.textContent = "0%";
  if (uploadModalStep) uploadModalStep.textContent = `0 / ${totalSteps}`;
  if (uploadModalBar) uploadModalBar.style.width = "0%";
  if (uploadModalHint) {
    uploadModalHint.textContent = "Please keep this tab open until upload reaches 100%.";
    uploadModalHint.classList.remove("hidden");
  }
  updateUploadModalCounters({
    createdProducts: 0,
    updatedProducts: 0,
    createdCategories: 0,
    createdSubCategories: 0,
    createdTags: 0,
    errors: 0
  });
}

function completeUploadModal(counters, totalSteps) {
  updateUploadModalCounters(counters);
  setUploadProgressPercent(100, "All done! Catalog refreshed.", `${totalSteps} / ${totalSteps}`);
  uploadModalSpinner?.classList.add("hidden");
  uploadModalCheck?.classList.remove("hidden");
  uploadModalBar?.classList.add("is-complete");
  uploadModalIcon?.classList.add(counters.errors > 0 ? "is-warning" : "is-complete");
  if (uploadModalTitle) {
    uploadModalTitle.textContent =
      counters.errors > 0 ? "Upload Finished with Warnings" : "Upload Complete!";
  }
  if (uploadModalHint) {
    uploadModalHint.textContent =
      counters.errors > 0
        ? "Some rows had errors. Check the Status column for details."
        : "Your products, categories, and tags have been saved.";
  }
  btnCloseUploadModal?.classList.remove("hidden");
}

function closeUploadModal() {
  if (isUploading) return;
  uploadProgressModal?.classList.add("hidden");
}

function setUploadProgressPercent(percent, label, stepText = "") {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));

  if (importProgressWrap) {
    importProgressWrap.classList.remove("hidden");
    if (importProgressText) importProgressText.textContent = label;
    if (importProgressPct) importProgressPct.textContent = `${clamped}%`;
    if (importProgressBar) importProgressBar.style.width = `${clamped}%`;
  }

  if (uploadModalSubtitle) uploadModalSubtitle.textContent = label;
  if (uploadModalPct) uploadModalPct.textContent = `${clamped}%`;
  if (uploadModalBar) uploadModalBar.style.width = `${clamped}%`;
  if (stepText && uploadModalStep) uploadModalStep.textContent = stepText;
}

async function executeImport(onlySelected) {
  if (isUploading) return;

  recalculateImportRowActions();

  const targets = parsedImportRows.filter(entry =>
    onlySelected ? entry.valid && entry.selected : entry.valid
  );

  if (targets.length === 0) {
    showStatus("No valid rows selected for upload.", "info");
    return;
  }

  isUploading = true;
  renderImportPreview();

  const counters = {
    createdProducts: 0,
    updatedProducts: 0,
    createdCategories: 0,
    createdSubCategories: 0,
    createdTags: 0,
    errors: 0
  };

  // Track saved items for relatedDesigns resolution & bidirectional sync
  const savedBatch = []; // { id, relatedRaw }
  const productNameToId = new Map();
  allProducts.forEach(p => {
    if (p.name) productNameToId.set(String(p.name).trim().toLowerCase(), p.id);
  });

  const totalSteps = targets.length;
  openUploadModal(totalSteps);
  setUploadProgressPercent(0, "Syncing existing categories & tags...", `0 / ${totalSteps}`);
  await waitForNextFrame();
  await refreshTaxonomyCaches();

  for (let i = 0; i < targets.length; i++) {
    const entry = targets[i];
    const d = entry.data;
    const startPct = Math.round(((i + 0.15) / totalSteps) * 90);
    setUploadProgressPercent(
      startPct,
      `Uploading ${i + 1} of ${totalSteps}: ${d.name}...`,
      `${i} / ${totalSteps}`
    );

    try {
      // 1. Category & Subcategory (auto-create if missing)
      let categoryId = null;
      let subCategoryId = null;

      if (d.category) {
        categoryId = await ensureCategory(d.category, null, counters);
        if (d.subCategory && categoryId) {
          subCategoryId = await ensureCategory(d.subCategory, categoryId, counters);
        }
      } else if (d.subCategory) {
        categoryId = await ensureCategory(d.subCategory, null, counters);
      }

      // 2. Tags (auto-create missing tags in `tags` collection, link by slug)
      const tagSlugs = [];
      let hasBestsellerTag = false;
      for (const rawTag of d.tagsList) {
        if (isBestsellerTagVariant(rawTag)) {
          hasBestsellerTag = true;
        }
        const slug = await ensureTag(rawTag, counters);
        if (slug && !tagSlugs.includes(slug)) {
          tagSlugs.push(slug);
        }
      }

      // 3. Build full product payload matching add-product.js / edit-product.js schema
      const payload = {
        name: d.name,
        description: d.description,
        basePrice: d.basePrice,
        salePrice: d.salePrice,
        inStock: d.inStock,
        isBestseller: Boolean(d.isBestseller || hasBestsellerTag),
        categoryId,
        subCategoryId,
        images: d.images,
        variants: {
          colors: d.colors,
          sizes: d.sizes
        },
        shipping: d.shipping,
        customOptions: d.customOptions,
        paymentSettings: d.paymentSettings,
        tags: tagSlugs
      };

      let savedId = null;

      if (entry.action === "update" && d.productId && productsById.has(d.productId)) {
        const existing = productsById.get(d.productId);
        payload.relatedDesigns = [];
        payload.updatedAt = Date.now();
        if (existing?.createdAt) {
          payload.createdAt = existing.createdAt;
        }
        await updateDoc(doc(db, "products", d.productId), payload);
        savedId = d.productId;
        counters.updatedProducts += 1;
        entry.importState = "saved";
        entry.importNote = "Updated";
      } else {
        payload.relatedDesigns = [];
        payload.createdAt = Date.now();
        const ref = await addDoc(collection(db, "products"), payload);
        savedId = ref.id;
        counters.createdProducts += 1;
        entry.importState = "saved";
        entry.importNote = "Created";
        entry.data.productId = savedId;
      }

      // Update local maps so subsequent rows can resolve names/IDs
      const mergedProduct = { id: savedId, ...payload };
      productsById.set(savedId, mergedProduct);
      productNameToId.set(d.name.trim().toLowerCase(), savedId);

      if (d.relatedDesignsRaw.length > 0) {
        savedBatch.push({ id: savedId, relatedRaw: d.relatedDesignsRaw });
      }
    } catch (err) {
      console.error(`Row ${entry.rowNumber} import failed:`, err);
      counters.errors += 1;
      entry.importState = "error";
      entry.importNote = err.message || "Save failed";
    }

    const donePct = Math.round(((i + 1) / totalSteps) * 90);
    updateUploadModalCounters(counters);
    setUploadProgressPercent(
      donePct,
      `Processed ${i + 1} of ${totalSteps}: ${d.name}`,
      `${i + 1} / ${totalSteps}`
    );
  }

  // 4. Resolve relatedDesigns (IDs or exact names) & sync bidirectionally
  if (savedBatch.length > 0) {
    for (let j = 0; j < savedBatch.length; j++) {
      const item = savedBatch[j];
      const relPct = 90 + Math.round(((j + 1) / savedBatch.length) * 6);
      setUploadProgressPercent(
        relPct,
        `Linking related designs (${j + 1}/${savedBatch.length})...`,
        `${totalSteps} / ${totalSteps}`
      );
      const resolvedIds = [];
      for (const token of item.relatedRaw) {
        const trimmed = token.trim();
        if (!trimmed) continue;
        let targetId = null;
        if (productsById.has(trimmed)) {
          targetId = trimmed;
        } else {
          const byName = productNameToId.get(trimmed.toLowerCase());
          if (byName) targetId = byName;
        }
        if (targetId && targetId !== item.id && !resolvedIds.includes(targetId)) {
          resolvedIds.push(targetId);
        }
      }

      if (resolvedIds.length > 0) {
        try {
          await updateDoc(doc(db, "products", item.id), {
            relatedDesigns: resolvedIds
          });

          // Bidirectional sync
          for (const rid of resolvedIds) {
            const refDoc = doc(db, "products", rid);
            const snap = await getDoc(refDoc);
            if (snap.exists()) {
              const otherData = snap.data();
              const arr = Array.isArray(otherData.relatedDesigns)
                ? [...otherData.relatedDesigns]
                : [];
              if (!arr.includes(item.id)) {
                arr.push(item.id);
                await updateDoc(refDoc, { relatedDesigns: arr });
              }
            }
          }
        } catch (err) {
          console.error("Related designs sync error:", err);
        }
      }
    }
  }

  setUploadProgressPercent(97, "Refreshing product catalog...", `${totalSteps} / ${totalSteps}`);
  isUploading = false;

  // Reload fresh catalog from D1 so Export table & filters stay in sync
  await loadCatalog();

  completeUploadModal(counters, totalSteps);

  const summaryParts = [];
  if (counters.createdProducts > 0) {
    summaryParts.push(`<strong>${counters.createdProducts}</strong> created`);
  }
  if (counters.updatedProducts > 0) {
    summaryParts.push(`<strong>${counters.updatedProducts}</strong> updated`);
  }
  if (counters.createdCategories > 0) {
    summaryParts.push(`<strong>${counters.createdCategories}</strong> new categor${counters.createdCategories === 1 ? "y" : "ies"}`);
  }
  if (counters.createdSubCategories > 0) {
    summaryParts.push(`<strong>${counters.createdSubCategories}</strong> new subcategor${counters.createdSubCategories === 1 ? "y" : "ies"}`);
  }
  if (counters.createdTags > 0) {
    summaryParts.push(`<strong>${counters.createdTags}</strong> new tag${counters.createdTags === 1 ? "" : "s"}`);
  }
  if (counters.errors > 0) {
    summaryParts.push(`<strong>${counters.errors}</strong> failed`);
  }

  showStatus(
    `Import finished: ${summaryParts.join(" &bull; ") || "No changes"}.`,
    counters.errors > 0 ? "info" : "success"
  );
}

/* ==================================================
   TABS & UI EVENTS
================================================== */

function switchTab(tabName) {
  tabButtons.forEach(btn => {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });

  if (tabName === "export") {
    panelExport?.classList.remove("hidden");
    panelImport?.classList.add("hidden");
  } else {
    panelExport?.classList.add("hidden");
    panelImport?.classList.remove("hidden");
  }
}

tabButtons.forEach(btn => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

btnCloseStatus?.addEventListener("click", hideStatus);

// Export Actions
btnDownloadTemplate?.addEventListener("click", handleDownloadTemplate);
btnQuickExportAll?.addEventListener("click", handleExportAll);
btnDownloadAll?.addEventListener("click", handleExportAll);
btnDownloadSelected?.addEventListener("click", handleExportSelected);
btnRefreshCatalog?.addEventListener("click", () => {
  hideStatus();
  loadCatalog();
});

// Export Filters
exportSearch?.addEventListener("input", renderExportTable);
exportCategoryFilter?.addEventListener("change", () => {
  populateSubCategoryFilter("");
  renderExportTable();
});
exportSubCategoryFilter?.addEventListener("change", renderExportTable);
exportTagFilter?.addEventListener("change", renderExportTable);
exportStockFilter?.addEventListener("change", renderExportTable);

// Export Row Selection
exportTableBody?.addEventListener("change", e => {
  const target = e.target;
  if (!target.classList.contains("export-row-check")) return;
  const id = target.dataset.id;
  if (!id) return;
  if (target.checked) {
    selectedExportIds.add(id);
  } else {
    selectedExportIds.delete(id);
  }
  const tr = target.closest("tr");
  tr?.classList.toggle("is-selected", target.checked);
  updateExportSelectionUI();
});

checkAllExportVisible?.addEventListener("change", () => {
  const filtered = getFilteredExportProducts();
  filtered.forEach(p => {
    if (checkAllExportVisible.checked) {
      selectedExportIds.add(p.id);
    } else {
      selectedExportIds.delete(p.id);
    }
  });
  renderExportTable();
});

btnSelectVisible?.addEventListener("click", () => {
  getFilteredExportProducts().forEach(p => selectedExportIds.add(p.id));
  renderExportTable();
});

btnSelectAllProducts?.addEventListener("click", () => {
  allProducts.forEach(p => selectedExportIds.add(p.id));
  renderExportTable();
});

btnClearExportSelection?.addEventListener("click", () => {
  selectedExportIds.clear();
  renderExportTable();
});

// Import Dropzone & File Input
excelUpload?.addEventListener("change", e => {
  const file = e.target.files?.[0];
  if (file) {
    handleExcelFileSelected(file);
  }
  // Reset input so choosing the same filename again still triggers change
  e.target.value = "";
});

excelDropzone?.addEventListener("dragover", e => {
  e.preventDefault();
  excelDropzone.classList.add("is-dragover");
});

excelDropzone?.addEventListener("dragleave", () => {
  excelDropzone.classList.remove("is-dragover");
});

excelDropzone?.addEventListener("drop", e => {
  e.preventDefault();
  excelDropzone.classList.remove("is-dragover");
  const file = e.dataTransfer?.files?.[0];
  if (file) {
    handleExcelFileSelected(file);
  }
});

// Import Mode & Selection
importModeSelect?.addEventListener("change", () => {
  recalculateImportRowActions();
  renderImportPreview();
});

importTableBody?.addEventListener("change", e => {
  const target = e.target;
  if (!target.classList.contains("import-row-check")) return;
  const idx = Number(target.dataset.idx);
  const entry = parsedImportRows[idx];
  if (!entry || !entry.valid) return;
  entry.selected = target.checked;
  renderImportPreview();
});

checkAllImportRows?.addEventListener("change", () => {
  parsedImportRows.forEach(entry => {
    if (entry.valid) {
      entry.selected = checkAllImportRows.checked;
    }
  });
  renderImportPreview();
});

btnImportSelectAll?.addEventListener("click", () => {
  parsedImportRows.forEach(entry => {
    if (entry.valid) entry.selected = true;
  });
  renderImportPreview();
});

btnImportClear?.addEventListener("click", () => {
  parsedImportRows.forEach(entry => {
    entry.selected = false;
  });
  renderImportPreview();
});

btnResetImport?.addEventListener("click", () => {
  if (isUploading) return;
  parsedImportRows = [];
  importPreviewSection?.classList.add("hidden");
  importProgressWrap?.classList.add("hidden");
  if (tabImportCount) tabImportCount.textContent = "0";
  if (uploadedFileMeta) {
    uploadedFileMeta.textContent =
      "Preview rows first, pick all or selected products, and auto-create missing categories, subcategories, and tags.";
  }
  hideStatus();
});

btnUploadSelected?.addEventListener("click", () => executeImport(true));
btnUploadAll?.addEventListener("click", () => executeImport(false));
btnCloseUploadModal?.addEventListener("click", closeUploadModal);
uploadProgressModal?.addEventListener("click", e => {
  if (e.target === uploadProgressModal && !isUploading) {
    closeUploadModal();
  }
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && !isUploading && !uploadProgressModal?.classList.contains("hidden")) {
    closeUploadModal();
  }
});

// Preserve backwards-compatible global helpers if anything calls them
window.downloadTemplate = handleDownloadTemplate;
window.exportProducts = handleExportAll;

/* ==================================================
   INIT
================================================== */

loadCatalog();