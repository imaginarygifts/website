/*==================================================
    SECTION EDITOR
==================================================*/

import { db, storage } from "../js/cloudflare-api.js";

import {
    collection,
    getDocs,
    query,
    orderBy
} from "../js/cloudflare-api.js";

import {
    ref,
    uploadBytes,
    getDownloadURL
} from "../js/cloudflare-api.js";


let cachedEditorProducts = null;
let editorProductsPromise = null;

async function loadEditorProducts(){

    if(cachedEditorProducts){
        return cachedEditorProducts;
    }

    if(!editorProductsPromise){
        editorProductsPromise = getDocs(
            collection(db, "products")
        )
        .then(snap => {
            const list = snap.docs
                .map(docSnap => {
                    const data = docSnap.data() || {};
                    const name = data.name || data.title || data.productName || "Untitled Product";
                    let image = "";
                    if(Array.isArray(data.images) && data.images.length){
                        const first = data.images[0];
                        image = typeof first === "string" ? first : (first?.url || first?.src || "");
                    } else {
                        image = data.image || data.imageUrl || data.thumbnail || "";
                    }
                    const basePrice = Number(data.basePrice || data.price || 0);
                    const salePrice = Number(data.salePrice || basePrice || 0);
                    return {
                        id: docSnap.id,
                        name,
                        image,
                        basePrice,
                        salePrice,
                        published: data.published !== false && data.active !== false
                    };
                })
                .sort((a, b) => a.name.localeCompare(b.name));

            cachedEditorProducts = list;
            return list;
        })
        .catch(err => {
            console.error("Failed to load products for editor:", err);
            editorProductsPromise = null;
            return [];
        });
    }

    return editorProductsPromise;

}


/*==================================================
    MAIN SECTION EDITOR
==================================================*/

export function renderSectionEditor({
    container,
    section,
    onUpdate,
    onSave,
    onDuplicate,
    onDelete,
    onRefresh,
    isNew = false,
    hasUnsavedChanges = false,
    frontendTheme = "dark"
}){

    container.innerHTML = "";

    if(!section){

        container.innerHTML = `

        <div class="editor-empty">

            <h3>No Section Selected</h3>

            <p>Select a section from the left panel.</p>

        </div>

        `;

        return;

    }

    const wrapper = document.createElement("div");

    wrapper.className = "section-editor";

    const saveLabel = isNew
        ? "Save & Add to Homepage"
        : "Save Section";

    wrapper.innerHTML = `

        <div class="editor-header">

            <h2>${capitalize(section.type)}</h2>

            <span class="editor-save-status ${hasUnsavedChanges || isNew ? "unsaved" : "saved"}" id="editorSaveStatus">
                ${isNew ? "Draft (Not Live)" : hasUnsavedChanges ? "Unsaved Changes" : "Saved"}
            </span>

        </div>

        <div class="editor-body">

            <div id="commonFields"></div>

            <div id="typeFields"></div>

        </div>

        <div class="editor-footer">

            <button type="button" id="saveSectionBtn" class="editor-save-btn ${hasUnsavedChanges || isNew ? "has-changes" : ""}">
                <i class="fa-solid fa-floppy-disk"></i>
                <span>${saveLabel}</span>
            </button>

            <button type="button" id="duplicateBtn">
                Duplicate
            </button>

            <button type="button" id="deleteBtn">
                Delete
            </button>

        </div>

    `;

    container.appendChild(wrapper);


    /*==================================================
        COMMON SETTINGS
        These apply to ALL section types
    ==================================================*/

    renderCommonFields(
        wrapper.querySelector("#commonFields"),
        section,
        onUpdate,
        frontendTheme
    );


    /*==================================================
        TYPE SPECIFIC SETTINGS
    ==================================================*/

    renderTypeEditor(
        wrapper.querySelector("#typeFields"),
        section,
        onUpdate
    );


    /*==================================================
        BUTTONS
    ==================================================*/

    const saveBtn = wrapper.querySelector("#saveSectionBtn");

    if(saveBtn){
        saveBtn.onclick = async () => {
            if(typeof onSave === "function"){
                saveBtn.disabled = true;
                const span = saveBtn.querySelector("span");
                const prevText = span ? span.textContent : "";
                if(span) span.textContent = "Saving...";
                try{
                    await onSave(section);
                } finally {
                    saveBtn.disabled = false;
                    if(span) span.textContent = prevText;
                }
            }
        };
    }

    wrapper.querySelector("#duplicateBtn")
        .onclick = onDuplicate;

    wrapper.querySelector("#deleteBtn")
        .onclick = onDelete;

}


/*==================================================
    COMMON FIELDS
    These fields work for EVERY section
==================================================*/

function renderCommonFields(
    container,
    section,
    onUpdate,
    frontendTheme = "dark"
){

    container.innerHTML = "";

    const isLightTheme =
        String(frontendTheme || "").trim().toLowerCase() === "light";

    const defaultTitlePreview = isLightTheme ? "#111827" : "#ffffff";
    const defaultSubtitlePreview = isLightTheme ? "#525866" : "#aaaaaa";
    const defaultBgPreview = isLightTheme ? "#f6f7f9" : "#08080b";


    /*==================================================
        TITLE
    ==================================================*/

    addTextField(
        container,
        "Title",
        section.title || "",
        value => {

            section.title = value;

            onUpdate(section);

        }
    );


    /*==================================================
        TITLE COLOR
        NEW - ALL SECTIONS
    ==================================================*/

    addColorField(
        container,
        "Title Color",
        section.titleColor || "",
        value => {

            section.titleColor = value;

            onUpdate(section);

        },
        {
            defaultValue: "",
            previewColor: defaultTitlePreview,
            legacyDefaults: ["#ffffff", "#fff"]
        }
    );


    /*==================================================
        SUBTITLE
    ==================================================*/

    addTextareaField(
        container,
        "Subtitle",
        section.subtitle || "",
        value => {

            section.subtitle = value;

            onUpdate(section);

        }
    );


    /*==================================================
        SUBTITLE COLOR
        NEW - ALL SECTIONS
    ==================================================*/

    addColorField(
        container,
        "Subtitle Color",
        section.subtitleColor || "",
        value => {

            section.subtitleColor = value;

            onUpdate(section);

        },
        {
            defaultValue: "",
            previewColor: defaultSubtitlePreview,
            legacyDefaults: ["#aaaaaa", "#aaa", "#a5a5ae"]
        }
    );


    /*==================================================
        BACKGROUND COLOR
    ==================================================*/

    addColorField(
        container,
        "Background Color",
        section.backgroundColor || "",
        value => {

            section.backgroundColor = value;

            onUpdate(section);

        },
        {
            defaultValue: "",
            previewColor: defaultBgPreview,
            legacyDefaults: [
                "#08080b",
                "#000000",
                "#000",
                "#0b0b0d",
                "#0b0b0f",
                "#0d0d11",
                "#0f0f13",
                "#0f0f14",
                "#111111",
                "#111"
            ]
        }
    );

}


/*==================================================
    TYPE ROUTER
==================================================*/

function renderTypeEditor(
    container,
    section,
    onUpdate
){

    container.innerHTML = "";

    switch(section.type){

        case "banner":

            renderBannerEditor(
                container,
                section,
                onUpdate
            );

            break;


        case "heading":

            renderHeadingEditor(
                container,
                section,
                onUpdate
            );

            break;


        case "productCarousel":

            renderProductCarouselEditor(
                container,
                section,
                onUpdate
            );

            break;


        case "imageCarousel":

            renderImageCarouselEditor(
                container,
                section,
                onUpdate
            );

            break;


        case "youtubeCarousel":

            renderYoutubeEditor(
                container,
                section,
                onUpdate
            );

            break;


        case "reviewCarousel":

            renderReviewEditor(
                container,
                section,
                onUpdate
            );

            break;


        case "spacer":

            renderSpacerEditor(
                container,
                section,
                onUpdate
            );

            break;

    }

}


/*==================================================
    TEXT FIELD
==================================================*/

function addTextField(
    parent,
    label,
    value,
    callback
){

    const div = document.createElement("div");

    div.className = "editor-field";

    div.innerHTML = `

        <label>${label}</label>

        <input
            type="text"
            value="${escapeAttribute(value)}"
        >

    `;

    div.querySelector("input")
        .addEventListener("input", e => {

            callback(e.target.value);

        });

    parent.appendChild(div);

}


/*==================================================
    TEXTAREA FIELD
==================================================*/

function addTextareaField(
    parent,
    label,
    value,
    callback
){

    const div = document.createElement("div");

    div.className = "editor-field";

    div.innerHTML = `

        <label>${label}</label>

        <textarea rows="3">${escapeHtml(value)}</textarea>

    `;

    div.querySelector("textarea")
        .addEventListener("input", e => {

            callback(e.target.value);

        });

    parent.appendChild(div);

}


/*==================================================
    NUMBER FIELD
==================================================*/

function addNumberField(
    parent,
    label,
    value,
    callback
){

    const div = document.createElement("div");

    div.className = "editor-field";

    div.innerHTML = `

        <label>${label}</label>

        <input
            type="number"
            value="${value}"
        >

    `;

    div.querySelector("input")
        .addEventListener("input", e => {

            callback(Number(e.target.value));

        });

    parent.appendChild(div);

}


/*==================================================
    CHECKBOX FIELD
==================================================*/

function addCheckboxField(
    parent,
    label,
    checked,
    callback
){

    const div = document.createElement("div");

    div.className = "editor-field";

    div.innerHTML = `

        <label>

            <input
                type="checkbox"
                ${checked ? "checked" : ""}
            >

            ${label}

        </label>

    `;

    div.querySelector("input")
        .addEventListener("change", e => {

            callback(e.target.checked);

        });

    parent.appendChild(div);

}


/*==================================================
    SELECT FIELD
==================================================*/

function addSelectField(
    parent,
    label,
    value,
    options,
    callback
){

    const div = document.createElement("div");

    div.className = "editor-field";

    const title = document.createElement("label");

    title.textContent = label;

    div.appendChild(title);

    const select = document.createElement("select");

    options.forEach(option => {

        const item = document.createElement("option");

        item.value = option.value;

        item.textContent = option.label;

        item.selected =
            option.value === value;

        select.appendChild(item);

    });

    select.addEventListener("change", e => {

        callback(e.target.value);

    });

    div.appendChild(select);

    parent.appendChild(div);

}


/*==================================================
    COLOR FIELD
==================================================*/

function addColorField(
    parent,
    label,
    value,
    callback,
    options = {}
){

    const defaultValue = options.defaultValue ?? "";
    const previewColor = options.previewColor || "#ffffff";
    const legacyDefaults = Array.isArray(options.legacyDefaults)
        ? options.legacyDefaults.map(c => String(c).toLowerCase())
        : [];
    const normalizedVal = String(value || "").trim().toLowerCase();
    const isUsingDefault =
        !normalizedVal ||
        normalizedVal === "default" ||
        legacyDefaults.includes(normalizedVal);

    const div = document.createElement("div");

    div.className = "editor-field";

    div.innerHTML = `

        <label>${label}</label>

        <div class="color-field-row">

            <input
                type="color"
                value="${
                    !isUsingDefault && isValidColor(value)
                    ? value
                    : previewColor
                }"
            >

            <span class="color-field-value">${
                isUsingDefault ? "Default" : escapeHtml(value)
            }</span>

            <button
                type="button"
                class="color-default-btn ${isUsingDefault ? "active" : ""}"
            >
                Default
            </button>

        </div>

    `;

    const colorInput = div.querySelector('input[type="color"]');
    const valueLabel = div.querySelector(".color-field-value");
    const defaultBtn = div.querySelector(".color-default-btn");

    colorInput.addEventListener("input", e => {

        const nextVal = e.target.value;

        valueLabel.textContent = nextVal;
        defaultBtn.classList.remove("active");

        callback(nextVal);

    });

    defaultBtn.addEventListener("click", () => {

        colorInput.value = previewColor;
        valueLabel.textContent = "Default";
        defaultBtn.classList.add("active");

        callback(defaultValue);

    });

    parent.appendChild(div);

}


/*==================================================
    HELPERS
==================================================*/

function capitalize(text){

    if(!text) return "";

    return text.charAt(0).toUpperCase()
        + text.slice(1);

}


function escapeHtml(value){

    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

}


function escapeAttribute(value){

    return escapeHtml(value);

}


function isValidColor(value){

    if(!value) return false;

    const color =
        document.createElement("input");

    color.type = "color";

    color.value = value;

    return color.value.toLowerCase() ===
        String(value).toLowerCase();

}


/*==================================================
    HEADING EDITOR
==================================================*/

function renderHeadingEditor(
    container,
    section,
    onUpdate
){

    addTextField(
        container,
        "Badge",
        section.badge || "",
        value => {

            section.badge = value;

            onUpdate(section);

        }
    );

}


/*==================================================
    SPACER EDITOR
==================================================*/

function renderSpacerEditor(
    container,
    section,
    onUpdate
){

    addNumberField(
        container,
        "Height (px)",
        section.height || 40,
        value => {

            section.height = value;

            onUpdate(section);

        }
    );


    addTextField(
        container,
        "Background",
        section.background || "transparent",
        value => {

            section.background = value;

            onUpdate(section);

        }
    );

}


/*==================================================
    BANNER EDITOR
==================================================*/

function renderBannerEditor(
    container,
    section,
    onUpdate
){

    container.innerHTML = "";

    /* AUTO PLAY */

    addCheckboxField(
        container,
        "Auto Play",
        section.autoPlay ?? true,
        value => {

            section.autoPlay = value;

            onUpdate(section);

        }
    );


    /* INTERVAL */

    addNumberField(
        container,
        "Interval (ms)",
        section.interval || 5000,
        value => {

            section.interval = value;

            onUpdate(section);

        }
    );


    /* SLIDES */

    renderSlides(
        container,
        section,
        onUpdate
    );


    /* ADD SLIDE */

    const addButton =
        document.createElement("button");

    addButton.type = "button";

    addButton.className =
        "editor-button";

    addButton.textContent =
        "Add Slide";


    addButton.onclick = () => {

        if(!section.slides){

            section.slides = [];

        }


        section.slides.push({

            title: "",

            subtitle: "",

            image: "",

            bannerLink: "",

            buttonText: "",

            buttonLink: ""

        });


        onUpdate(section);


        renderBannerEditor(
            container,
            section,
            onUpdate
        );

    };


    container.appendChild(
        addButton
    );

}


/*==================================================
    SLIDES
==================================================*/

function renderSlides(
    container,
    section,
    onUpdate
){

    if(!section.slides){

        section.slides = [];

    }


    section.slides.forEach(
        (slide, index) => {

            const card =
                document.createElement("div");

            card.className =
                "editor-card";


            card.innerHTML = `

                <h3>
                    Slide ${index + 1}
                </h3>

            `;


            container.appendChild(card);


            /* TITLE */

            addTextField(
                card,
                "Title",
                slide.title || "",
                value => {

                    slide.title = value;

                    onUpdate(section);

                }
            );


            /* SUBTITLE */

            addTextareaField(
                card,
                "Subtitle",
                slide.subtitle || "",
                value => {

                    slide.subtitle = value;

                    onUpdate(section);

                }
            );


            /* BANNER IMAGE */

            addImageUploadField(
                card,
                "Banner Image",
                slide.image || "",
                "homepage/banners",
                url => {

                    slide.image = url;

                    onUpdate(section);

                }
            );


            /* BANNER LINK */

            addTextField(
                card,
                "Banner Link",
                slide.bannerLink || "",
                value => {

                    slide.bannerLink = value;

                    onUpdate(section);

                }
            );


            /* BUTTON TEXT */

            addTextField(
                card,
                "Button Text",
                slide.buttonText || "",
                value => {

                    slide.buttonText = value;

                    onUpdate(section);

                }
            );


            /* BUTTON LINK */

            addTextField(
                card,
                "Button Link",
                slide.buttonLink || "",
                value => {

                    slide.buttonLink = value;

                    onUpdate(section);

                }
            );


            /* REMOVE SLIDE */

            const remove =
                document.createElement("button");

            remove.type = "button";

            remove.className =
                "editor-danger";

            remove.textContent =
                "Remove Slide";


            remove.onclick = () => {

                section.slides.splice(
                    index,
                    1
                );


                onUpdate(section);


                renderBannerEditor(
                    container,
                    section,
                    onUpdate
                );

            };


            card.appendChild(
                remove
            );

        }
    );

}


/*==================================================
    PRODUCT CAROUSEL EDITOR
==================================================*/

async function renderProductCarouselEditor(
    container,
    section,
    onUpdate
){

    /*
        View All Link intentionally removed.
    */


    /* CATEGORY */

    await renderCategoryDropdown(
        container,
        section,
        onUpdate
    );


    /* TAGS */

    await renderTagDropdown(
        container,
        section,
        onUpdate
    );


    /* LIMIT */

    addNumberField(
        container,
        "Products Limit",
        section.limit || 10,
        value => {

            section.limit = value;

            onUpdate(section);

        }
    );


    /* AUTO PLAY */

    addCheckboxField(
        container,
        "Auto Play",
        section.autoPlay || false,
        value => {

            section.autoPlay = value;

            onUpdate(section);

        }
    );


    /* INTERVAL */

    addNumberField(
        container,
        "Auto Play Interval",
        section.interval || 5000,
        value => {

            section.interval = value;

            onUpdate(section);

        }
    );

}


/*==================================================
    IMAGE CAROUSEL EDITOR
==================================================*/

function renderImageCarouselEditor(
    container,
    section,
    onUpdate
){

    container.innerHTML = "";

    /* IMAGE SHAPE / ASPECT RATIO */

    addSelectField(
        container,
        "Image Shape / Ratio",
        section.imageShape || "square",
        [
            { value: "square", label: "Square (1:1)" },
            { value: "round", label: "Round (Circle)" },
            { value: "rect-9-16", label: "Rectangle (9:16 Portrait)" },
            { value: "rect-16-9", label: "Rectangle (16:9 Landscape)" }
        ],
        value => {

            section.imageShape = value;

            onUpdate(section);

        }
    );

    if(!section.images){

        section.images = [];

    }


    section.images.forEach(
        (image, index) => {

            const card =
                document.createElement("div");

            card.className =
                "editor-card";


            card.innerHTML = `

                <h3>
                    Image ${index + 1}
                </h3>

            `;


            container.appendChild(card);


            /* IMAGE */

            addImageUploadField(
                card,
                "Image",
                image.src,
                "homepage/images",
                url => {

                    image.src = url;

                    onUpdate(section);

                }
            );


            /* TITLE */

            addTextField(
                card,
                "Title",
                image.title || "",
                value => {

                    image.title = value;

                    onUpdate(section);

                }
            );


            /* LINK */

            addTextField(
                card,
                "Link",
                image.link || "",
                value => {

                    image.link = value;

                    onUpdate(section);

                }
            );


            /* REMOVE */

            const remove =
                document.createElement("button");

            remove.type = "button";

            remove.className =
                "editor-danger";

            remove.textContent =
                "Remove";


            remove.onclick = () => {

                section.images.splice(
                    index,
                    1
                );


                onUpdate(section);


                renderImageCarouselEditor(
                    container,
                    section,
                    onUpdate
                );

            };


            card.appendChild(
                remove
            );

        }
    );


    /* ADD IMAGE */

    const add =
        document.createElement("button");

    add.type = "button";

    add.className =
        "editor-button";

    add.textContent =
        "Add Image";


    add.onclick = () => {

        section.images.push({

            src: "",

            title: "",

            link: ""

        });


        onUpdate(section);


        renderImageCarouselEditor(
            container,
            section,
            onUpdate
        );

    };


    container.appendChild(
        add
    );

}


/*==================================================
    YOUTUBE EDITOR
==================================================*/

function renderYoutubeEditor(
    container,
    section,
    onUpdate
){

    container.innerHTML = "";

    const renderToken = String(Date.now() + Math.random());
    container.dataset.ytRenderToken = renderToken;

    if(!section.videos){

        section.videos = [];

    }


    section.videos.forEach(
        (video, index) => {

            const card =
                document.createElement("div");

            card.className =
                "editor-card";


            card.innerHTML = `

                <h3>
                    Video ${index + 1}
                </h3>

            `;


            container.appendChild(
                card
            );


            /* YOUTUBE URL */

            addTextField(
                card,
                "YouTube URL",
                video.url || "",
                value => {

                    video.url = value;

                    onUpdate(section);

                }
            );


            /* TITLE */

            addTextField(
                card,
                "Title",
                video.title || "",
                value => {

                    video.title = value;

                    onUpdate(section);

                }
            );


            /* LINKED PRODUCT */

            addVideoProductPicker(
                card,
                video,
                () => {
                    onUpdate(section);
                },
                renderToken,
                container
            );


            /* REMOVE */

            const remove =
                document.createElement("button");

            remove.type = "button";

            remove.className =
                "editor-danger";

            remove.textContent =
                "Remove";


            remove.onclick = () => {

                section.videos.splice(
                    index,
                    1
                );


                onUpdate(section);


                renderYoutubeEditor(
                    container,
                    section,
                    onUpdate
                );

            };


            card.appendChild(
                remove
            );

        }
    );


    /* ADD VIDEO */

    const add =
        document.createElement("button");

    add.type = "button";

    add.className =
        "editor-button";

    add.textContent =
        "Add Video";


    add.onclick = () => {

        section.videos.push({

            url: "",

            title: "",

            productId: "",

            productName: "",

            productImage: "",

            productPrice: 0,

            productOldPrice: 0

        });


        onUpdate(section);


        renderYoutubeEditor(
            container,
            section,
            onUpdate
        );

    };


    container.appendChild(
        add
    );

}


/*==================================================
    VIDEO LINKED PRODUCT PICKER
==================================================*/

function addVideoProductPicker(
    parent,
    video,
    onChange,
    renderToken,
    rootContainer
){

    const field = document.createElement("div");
    field.className = "editor-field video-product-picker";

    field.innerHTML = `
        <label>Select Product (Optional)</label>
        <div class="video-linked-preview ${video.productId ? "" : "hidden"}"></div>
        <div class="video-product-picker-box">
            <input
                type="search"
                class="video-product-search"
                placeholder="Search product..."
                autocomplete="off"
            >
            <div class="video-product-dropdown hidden" role="listbox" aria-label="Select product to link"></div>
        </div>
    `;

    parent.appendChild(field);

    const previewBox = field.querySelector(".video-linked-preview");
    const pickerBox = field.querySelector(".video-product-picker-box");
    const searchInput = field.querySelector(".video-product-search");
    const dropdownEl = field.querySelector(".video-product-dropdown");

    let allProducts = [];
    let isLoaded = false;

    function hideDropdown(){
        dropdownEl.classList.add("hidden");
    }

    function openDropdown(){
        renderProductRows(searchInput.value);
        dropdownEl.classList.remove("hidden");
    }

    function clearLinkedProduct(shouldFocus = false){
        video.productId = "";
        video.productName = "";
        video.productImage = "";
        video.productPrice = 0;
        video.productOldPrice = 0;
        searchInput.value = "";
        renderPreview();
        onChange();
        if(shouldFocus){
            searchInput.focus();
            openDropdown();
        } else {
            hideDropdown();
        }
    }

    function selectProduct(prod){
        if(!prod){
            clearLinkedProduct(false);
            return;
        }
        video.productId = prod.id;
        video.productName = prod.name;
        video.productImage = prod.image || "";
        video.productPrice = Number(prod.salePrice || 0);
        video.productOldPrice = prod.basePrice > prod.salePrice ? Number(prod.basePrice) : 0;
        searchInput.value = prod.name;
        renderPreview();
        hideDropdown();
        onChange();
    }

    function renderPreview(){
        if(!video.productId){
            previewBox.classList.add("hidden");
            previewBox.innerHTML = "";
            return;
        }

        const price = Number(video.productPrice || 0);
        previewBox.classList.remove("hidden");
        previewBox.innerHTML = `
            ${video.productImage
                ? `<img src="${escapeAttribute(video.productImage)}" alt="${escapeAttribute(video.productName || "Product")}">`
                : `<div class="video-linked-thumb-empty"><i class="fa-solid fa-box"></i></div>`
            }
            <div class="video-linked-info">
                <div class="video-linked-name">${escapeHtml(video.productName || video.productId)}</div>
                ${price > 0 ? `<div class="video-linked-price">₹${price.toLocaleString("en-IN")}</div>` : ""}
            </div>
            <button type="button" class="video-linked-clear" title="Unlink product">&times;</button>
        `;

        previewBox.querySelector(".video-linked-clear")?.addEventListener("click", () => {
            clearLinkedProduct(true);
        });
    }

    function renderProductRows(filterText = ""){
        if(!isLoaded){
            dropdownEl.innerHTML = `<div class="video-product-empty">Loading products...</div>`;
            return;
        }

        const q = String(filterText || "").trim().toLowerCase();
        const filtered = q
            ? allProducts.filter(p =>
                p.name.toLowerCase().includes(q) ||
                p.id.toLowerCase().includes(q)
            )
            : allProducts;

        if(!allProducts.length){
            dropdownEl.innerHTML = `<div class="video-product-empty">No products found in store.</div>`;
            return;
        }

        if(!filtered.length){
            dropdownEl.innerHTML = `<div class="video-product-empty">No products match "${escapeHtml(filterText.trim())}".</div>`;
            return;
        }

        dropdownEl.innerHTML = "";

        filtered.forEach(p => {
            const isSelected = Boolean(video.productId && video.productId === p.id);
            const row = document.createElement("button");
            row.type = "button";
            row.className = `video-product-row${isSelected ? " selected" : ""}`;
            row.setAttribute("role", "option");
            row.setAttribute("aria-selected", isSelected ? "true" : "false");

            const hasOld = p.basePrice > p.salePrice && p.salePrice > 0;
            const priceHtml = p.salePrice > 0
                ? `<div class="vpr-prices"><span class="vpr-price">₹${p.salePrice.toLocaleString("en-IN")}</span>${hasOld ? `<span class="vpr-old">₹${p.basePrice.toLocaleString("en-IN")}</span>` : ""}</div>`
                : "";

            row.innerHTML = `
                <div class="vpr-thumb">
                    ${p.image
                        ? `<img src="${escapeAttribute(p.image)}" alt="${escapeAttribute(p.name)}" loading="lazy">`
                        : `<div class="vpr-thumb-empty"><i class="fa-solid fa-image"></i></div>`
                    }
                </div>
                <div class="vpr-body">
                    <div class="vpr-name">${escapeHtml(p.name)}</div>
                    ${priceHtml}
                </div>
                ${isSelected ? `<span class="vpr-check"><i class="fa-solid fa-check"></i></span>` : ""}
            `;

            row.addEventListener("mousedown", (e) => {
                e.preventDefault();
            });

            row.addEventListener("click", (e) => {
                e.preventDefault();
                e.stopPropagation();
                selectProduct(p);
            });

            dropdownEl.appendChild(row);
        });
    }

    if(video.productId && video.productName){
        searchInput.value = video.productName;
    }

    renderPreview();

    searchInput.addEventListener("focus", () => {
        if(video.productId && searchInput.value === video.productName){
            renderProductRows("");
        } else {
            renderProductRows(searchInput.value);
        }
        dropdownEl.classList.remove("hidden");
    });

    searchInput.addEventListener("input", () => {
        openDropdown();
    });

    const handleOutsideClick = (event) => {
        if(!document.body.contains(field)){
            document.removeEventListener("click", handleOutsideClick);
            return;
        }
        if(!pickerBox.contains(event.target)){
            hideDropdown();
        }
    };
    document.addEventListener("click", handleOutsideClick);

    loadEditorProducts().then(products => {
        if(rootContainer.dataset.ytRenderToken !== renderToken){
            return;
        }
        allProducts = products;
        isLoaded = true;
        if(video.productId && !video.productName){
            const matched = products.find(p => p.id === video.productId);
            if(matched){
                video.productName = matched.name;
                video.productImage = matched.image;
                video.productPrice = matched.salePrice;
                video.productOldPrice = matched.basePrice > matched.salePrice ? matched.basePrice : 0;
                searchInput.value = matched.name;
                renderPreview();
            }
        }
        if(!dropdownEl.classList.contains("hidden")){
            renderProductRows(searchInput.value);
        }
    });

}


/*==================================================
    REVIEW EDITOR
==================================================*/

function renderReviewEditor(
    container,
    section,
    onUpdate
){

    addNumberField(
        container,
        "Reviews Limit",
        section.limit || 10,
        value => {

            section.limit = value;

            onUpdate(section);

        }
    );


    addCheckboxField(
        container,
        "Auto Play",
        section.autoPlay ?? true,
        value => {

            section.autoPlay = value;

            onUpdate(section);

        }
    );


    addNumberField(
        container,
        "Interval (ms)",
        section.interval || 5000,
        value => {

            section.interval = value;

            onUpdate(section);

        }
    );

}


/*==================================================
    IMAGE PREVIEW
==================================================*/

function createImagePreview(
    parent,
    image
){

    const preview =
        document.createElement("img");

    preview.className =
        "editor-image-preview";

    preview.src =
        image || "";

    preview.onerror = () => {

        preview.style.display =
            "none";

    };

    parent.appendChild(
        preview
    );

    return preview;

}


/*==================================================
    VALIDATION
==================================================*/

function isValidUrl(url){

    try{

        new URL(url);

        return true;

    }
    catch{

        return false;

    }

}


function isEmpty(value){

    return value === undefined ||
           value === null ||
           value === "";

}


/*==================================================
    SAVE HELPER
==================================================*/

function saveSection(
    section,
    onUpdate
){

    if(!section) return;

    section.updatedAt =
        Date.now();

    onUpdate(section);

}


/*==================================================
    REFRESH HELPER
==================================================*/

function rerender(
    renderer,
    container,
    section,
    onUpdate
){

    container.innerHTML = "";

    renderer(
        container,
        section,
        onUpdate
    );

}


/*==================================================
    Cloudflare IMAGE UPLOAD
==================================================*/

async function uploadImage(
    file,
    folder
){

    if(!file) return "";

    const extension =
        file.name
            .split(".")
            .pop();


    const fileName =
        `${Date.now()}-${Math.random()
        .toString(36)
        .substring(2,8)}.${extension}`;


    const storageRef =
        ref(
            storage,
            `${folder}/${fileName}`
        );


    await uploadBytes(
        storageRef,
        file
    );


    return await getDownloadURL(
        storageRef
    );

}


/*==================================================
    IMAGE UPLOAD FIELD
==================================================*/

function addImageUploadField(
    parent,
    label,
    image,
    folder,
    callback
){

    const div =
        document.createElement("div");

    div.className =
        "editor-field";


    const title =
        document.createElement("label");

    title.textContent =
        label;


    div.appendChild(
        title
    );


    /* IMAGE PREVIEW */

    const preview =
        document.createElement("img");

    preview.className =
        "editor-image-preview";


    preview.src =
        image || "";


    preview.style.maxWidth =
        "180px";


    preview.style.marginBottom =
        "10px";


    preview.style.display =
        image
        ? "block"
        : "none";


    div.appendChild(
        preview
    );


    /* FILE INPUT */

    const input =
        document.createElement("input");

    input.type =
        "file";

    input.accept =
        "image/*";


    input.onchange =
        async e => {

            const file =
                e.target.files[0];


            if(!file) return;


            input.disabled =
                true;


            input.value =
                "";


            try{

                const url =
                    await uploadImage(
                        file,
                        folder
                    );


                preview.src =
                    url;


                preview.style.display =
                    "block";


                callback(url);

            }
            catch(error){

                console.error(
                    "Image upload error:",
                    error
                );


                alert(
                    "Image upload failed"
                );

            }


            input.disabled =
                false;

        };


    div.appendChild(
        input
    );


    parent.appendChild(
        div
    );

}


/*==================================================
    CATEGORY DROPDOWN
==================================================*/

async function renderCategoryDropdown(
    parent,
    section,
    onUpdate
){

    try{

        const snap =
            await getDocs(
                query(
                    collection(
                        db,
                        "categories"
                    ),
                    orderBy("order")
                )
            );


        const categories = [];


        snap.forEach(doc => {

            categories.push({

                id: doc.id,

                ...doc.data()

            });

        });


        const div =
            document.createElement("div");

        div.className =
            "editor-field";


        const label =
            document.createElement("label");

        label.textContent =
            "Category";


        div.appendChild(
            label
        );


        const select =
            document.createElement("select");


        select.innerHTML = `

            <option value="">
                All Products
            </option>

        `;


        const mains =
            categories.filter(
                c => !c.parentId
            );


        mains.forEach(main => {

            const option =
                document.createElement("option");


            option.value =
                main.id;


            option.textContent =
                main.name;


            option.dataset.type =
                "main";


            select.appendChild(
                option
            );


            categories
                .filter(
                    c =>
                        c.parentId ===
                        main.id
                )
                .forEach(sub => {

                    const subOption =
                        document.createElement(
                            "option"
                        );


                    subOption.value =
                        sub.id;


                    subOption.textContent =
                        "— " + sub.name;


                    subOption.dataset.type =
                        "sub";


                    select.appendChild(
                        subOption
                    );

                });

        });


        select.value =
            section.categoryId || "";


        select.onchange = () => {

            const selected =
                select.selectedOptions[0];


            section.categoryId =
                selected.value;


            section.categoryType =
                selected.dataset.type || "";


            onUpdate(section);

        };


        div.appendChild(
            select
        );


        parent.appendChild(
            div
        );

    }
    catch(error){

        console.error(
            "Category loading error:",
            error
        );

    }

}


/*==================================================
    TAG DROPDOWN
==================================================*/

async function renderTagDropdown(
    parent,
    section,
    onUpdate
){

    try{

        const snap =
            await getDocs(
                collection(
                    db,
                    "tags"
                )
            );


        const div =
            document.createElement("div");


        div.className =
            "editor-field";


        div.innerHTML =
            "<label>Tags</label>";


        section.tags ??= [];


        snap.forEach(doc => {

            const tag =
                doc.data();


            const label =
                document.createElement("label");


            label.style.display =
                "block";


            const checkbox =
                document.createElement("input");


            checkbox.type =
                "checkbox";


            checkbox.checked =
                section.tags.includes(
                    tag.slug
                );


            checkbox.onchange = () => {

                if(checkbox.checked){

                    if(
                        !section.tags.includes(
                            tag.slug
                        )
                    ){

                        section.tags.push(
                            tag.slug
                        );

                    }

                }
                else{

                    section.tags =
                        section.tags.filter(
                            t =>
                                t !== tag.slug
                        );

                }


                onUpdate(section);

            };


            label.appendChild(
                checkbox
            );


            label.append(
                " " + tag.name
            );


            div.appendChild(
                label
            );

        });


        parent.appendChild(
            div
        );

    }
    catch(error){

        console.error(
            "Tags loading error:",
            error
        );

    }

}


/*==================================================
    EXPORTS
==================================================*/

export {

    addTextField,

    addTextareaField,

    addNumberField,

    addCheckboxField,

    addSelectField,

    addColorField,

    createImagePreview,

    saveSection,

    uploadImage

};