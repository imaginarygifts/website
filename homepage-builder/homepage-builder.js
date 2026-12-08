/*==================================================
    HOMEPAGE BUILDER
    MOBILE FRIENDLY VERSION
==================================================*/

import { db } from "../js/cloudflare-api.js";

import {
    collection,
    getDocs,
    getDoc,
    addDoc,
    updateDoc,
    deleteDoc,
    doc,
    query,
    orderBy
} from "../js/cloudflare-api.js";

import {
    renderSectionEditor
} from "./section-editor.js";


/*==================================================
    ELEMENTS
==================================================*/

const sectionNameInput =
    document.getElementById("sectionName");

const sectionTypeSelect =
    document.getElementById("sectionType");

const addSectionBtn =
    document.getElementById("addSectionBtn");

const sectionList =
    document.getElementById("sectionList");

const sectionsEmpty =
    document.getElementById("sectionsEmpty");

const sectionCount =
    document.getElementById("sectionCount");

const publishBtn =
    document.getElementById("publishBtn");

const toast =
    document.getElementById("toast");

const toastMessage =
    document.getElementById("toastMessage");

const loader =
    document.getElementById("loader");


/*==================================================
    DATA
==================================================*/

let homepageSections = [];

let expandedSectionId = null;

let draggedSectionId = null;

const unsavedSectionIds = new Set();

let activeFrontendTheme = "dark";

try {
    if (localStorage.getItem("ig_frontend_theme") === "light") {
        activeFrontendTheme = "light";
    }
} catch {}

function isDraftSection(section){
    return Boolean(section?.isNew || String(section?.id || "").startsWith("draft-"));
}


/*==================================================
    SECTION INFORMATION
==================================================*/

const sectionInfo = {

    heading: {

        label: "Heading",

        icon: "fa-heading"

    },

    spacer: {

        label: "Spacer",

        icon: "fa-arrows-up-down"

    },

    banner: {

        label: "Banner",

        icon: "fa-image"

    },

    imageCarousel: {

        label: "Image Carousel",

        icon: "fa-images"

    },

    productCarousel: {

        label: "Product Carousel",

        icon: "fa-box"

    },

    youtubeCarousel: {

        label: "YouTube Carousel",

        icon: "fa-circle-play"

    },

    reviewCarousel: {

        label: "Reviews Carousel",

        icon: "fa-star"

    }

};


/*==================================================
    INIT
==================================================*/

document.addEventListener(
    "DOMContentLoaded",
    initBuilder
);


/*==================================================
    INITIALIZE
==================================================*/

async function initBuilder(){

    bindEvents();

    showLoader(true);

    try{

        await Promise.all([
            loadFrontendThemeSetting(),
            loadSections()
        ]);

        renderSectionList();

    }

    catch(error){

        console.error(
            "Homepage builder initialization failed:",
            error
        );

        showToast(
            "Failed to load homepage sections",
            "error"
        );

    }

    finally{

        showLoader(false);

    }

}


/*==================================================
    EVENTS
==================================================*/

function bindEvents(){

    /* Add section */

    addSectionBtn?.addEventListener(
        "click",
        createNewSection
    );


    /* Publish */

    publishBtn?.addEventListener(
        "click",
        publishHomepage
    );


    /* Enter in section name */

    sectionNameInput?.addEventListener(
        "keydown",
        event=>{

            if(
                event.key === "Enter"
            ){

                event.preventDefault();

                createNewSection();

            }

        }
    );

}


/*==================================================
    LOAD SECTIONS
==================================================*/

async function loadFrontendThemeSetting(){

    try{

        const snap = await getDoc(
            doc(db, "settings", "general")
        );

        if(snap.exists()){
            const data = snap.data() || {};
            activeFrontendTheme =
                String(data.frontendTheme || "").trim().toLowerCase() === "light"
                    ? "light"
                    : "dark";

            try{
                localStorage.setItem("ig_frontend_theme", activeFrontendTheme);
            } catch {}
        }

    } catch(error){

        console.warn("Could not load frontend theme setting:", error);

    }

}

async function loadSections(){

    const q = query(

        collection(
            db,
            "homepageSections"
        ),

        orderBy("order")

    );

    const snapshot =
        await getDocs(q);

    homepageSections =
        snapshot.docs.map(item=>({

            id:item.id,

            ...item.data()

        }));

}


/*==================================================
    RENDER SECTION LIST
==================================================*/

function renderSectionList(){

    sectionList.innerHTML = "";


    /* Empty */

    if(
        homepageSections.length === 0
    ){

        sectionList.appendChild(
            sectionsEmpty
        );

        sectionsEmpty.classList.remove(
            "hidden"
        );

        updateSectionCount();

        return;

    }


    sectionsEmpty.classList.add(
        "hidden"
    );


    homepageSections.forEach(
        (section,index)=>{

            const card =
                createSectionCard(
                    section,
                    index
                );

            sectionList.appendChild(card);

        }
    );


    updateSectionCount();

}


/*==================================================
    CREATE SECTION CARD
==================================================*/

function createSectionCard(
    section,
    index
){

    const info =
        sectionInfo[section.type] || {

            label:section.type,

            icon:"fa-layer-group"

        };


    const card =
        document.createElement("div");

    card.className =
        "builder-section";


    card.dataset.id =
        section.id;


    if(
        expandedSectionId ===
        section.id
    ){

        card.classList.add(
            "active"
        );

    }


    /*================================================
        HEADER
    =================================================*/

    const header =
        document.createElement("div");

    header.className =
        "section-card-header";


    /* Drag */

    const drag =
        document.createElement("div");

    drag.className =
        "section-drag";

    drag.innerHTML = `
        <i class="fa-solid fa-grip-vertical"></i>
    `;

    drag.draggable = true;


    /* Icon */

    const icon =
        document.createElement("div");

    icon.className =
        "section-icon";

    icon.innerHTML = `
        <i class="fa-solid ${info.icon}"></i>
    `;


    /* Info */

    const infoBox =
        document.createElement("div");

    infoBox.className =
        "section-info";


    const title =
        document.createElement("div");

    title.className =
        "section-title";

    title.textContent =
        section.title ||
        info.label;


    const type =
        document.createElement("div");

    type.className =
        "section-type";

    const isDraft = isDraftSection(section);
    const isDirty = unsavedSectionIds.has(section.id);

    type.innerHTML = `
        <span>${info.label}</span>
        ${
            isDraft
            ? `<span class="section-status-badge draft">Draft — Not Live</span>`
            : isDirty
            ? `<span class="section-status-badge unsaved">Unsaved Changes</span>`
            : ""
        }
    `;


    infoBox.appendChild(title);

    infoBox.appendChild(type);


    /* Actions */

    const actions =
        document.createElement("div");

    actions.className =
        "section-actions";


    /* Edit */

    const editBtn =
        document.createElement("button");

    editBtn.type =
        "button";

    editBtn.className =
        "section-action edit";

    editBtn.title =
        "Edit";

    editBtn.innerHTML = `
        <i class="fa-solid ${
            expandedSectionId === section.id
            ? "fa-chevron-up"
            : "fa-chevron-down"
        }"></i>
    `;

    editBtn.addEventListener(
        "click",
        event=>{

            event.stopPropagation();

            toggleSectionEditor(
                section.id
            );

        }
    );


    /* Delete */

    const deleteBtn =
        document.createElement("button");

    deleteBtn.type =
        "button";

    deleteBtn.className =
        "section-action delete";

    deleteBtn.title =
        "Delete";

    deleteBtn.innerHTML = `
        <i class="fa-regular fa-trash-can"></i>
    `;

    deleteBtn.addEventListener(
        "click",
        async event=>{

            event.stopPropagation();

            await deleteSection(
                section
            );

        }
    );


    actions.appendChild(
        editBtn
    );

    actions.appendChild(
        deleteBtn
    );


    header.appendChild(
        drag
    );

    header.appendChild(
        icon
    );

    header.appendChild(
        infoBox
    );

    header.appendChild(
        actions
    );


    card.appendChild(
        header
    );


    /*================================================
        EDITOR
    =================================================*/

    if(
        expandedSectionId ===
        section.id
    ){

        const editorContainer =
            document.createElement("div");

        editorContainer.className =
            "section-editor-container";


        renderSectionEditor({

            container:
                editorContainer,

            section:
                section,

            isNew:
                isDraftSection(section),

            hasUnsavedChanges:
                unsavedSectionIds.has(section.id),

            frontendTheme:
                activeFrontendTheme,

            onUpdate:
                updatedSection=>{

                    handleSectionUpdate(
                        updatedSection
                    );

                },

            onSave:
                async updatedSection=>{

                    await saveSectionToHomepage(
                        updatedSection
                    );

                },

            onDuplicate:
                async()=>{

                    await duplicateSection(
                        section
                    );

                },

            onDelete:
                async()=>{

                    await deleteSection(
                        section
                    );

                },

            onRefresh:
                async()=>{

                }

        });


        card.appendChild(
            editorContainer
        );

    }


    /*================================================
        DRAG EVENTS
    =================================================*/

    card.addEventListener(
        "dragstart",
        event=>{

            draggedSectionId =
                section.id;

            card.classList.add(
                "dragging"
            );

            event.dataTransfer.effectAllowed =
                "move";

            event.dataTransfer.setData(
                "text/plain",
                section.id
            );

        }
    );


    card.addEventListener(
        "dragend",
        ()=>{

            card.classList.remove(
                "dragging"
            );

            draggedSectionId =
                null;

            document
                .querySelectorAll(
                    ".drag-over"
                )
                .forEach(item=>{

                    item.classList.remove(
                        "drag-over"
                    );

                });

        }
    );


    card.addEventListener(
        "dragover",
        event=>{

            event.preventDefault();

            if(
                draggedSectionId ===
                section.id
            ){

                return;

            }

            card.classList.add(
                "drag-over"
            );

        }
    );


    card.addEventListener(
        "dragleave",
        ()=>{

            card.classList.remove(
                "drag-over"
            );

        }
    );


    card.addEventListener(
        "drop",
        async event=>{

            event.preventDefault();

            card.classList.remove(
                "drag-over"
            );

            const draggedId =
                event.dataTransfer.getData(
                    "text/plain"
                );

            if(
                !draggedId ||
                draggedId === section.id
            ){

                return;

            }

            await moveSection(
                draggedId,
                section.id
            );

        }
    );


    return card;

}


/*==================================================
    TOGGLE EDITOR
==================================================*/

function toggleSectionEditor(
    id
){

    if(
        expandedSectionId === id
    ){

        expandedSectionId =
            null;

    }

    else{

        expandedSectionId =
            id;

    }

    renderSectionList();


    /* Scroll selected section */

    if(
        expandedSectionId === id
    ){

        requestAnimationFrame(()=>{

            const card =
                sectionList.querySelector(
                    `[data-id="${id}"]`
                );

            card?.scrollIntoView({

                behavior:"smooth",

                block:"nearest"

            });

        });

    }

}


/*==================================================
    CREATE NEW SECTION (LOCAL DRAFT UNTIL SAVED)
==================================================*/

async function createNewSection(){

    const name =
        sectionNameInput.value.trim();

    const type =
        sectionTypeSelect.value;


    if(!name){

        showToast(
            "Please enter a section name",
            "error"
        );

        sectionNameInput.focus();

        return;

    }


    if(!type){

        showToast(
            "Please select a section type",
            "error"
        );

        sectionTypeSelect.focus();

        return;

    }


    const data =
        getDefaultSection(
            type
        );


    data.title =
        name;


    data.order =
        homepageSections.length + 1;


    data.createdAt =
        Date.now();


    data.updatedAt =
        Date.now();


    data.published =
        false;


    const draftId =
        `draft-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;


    const newSection = {

        id: draftId,

        isNew: true,

        ...data

    };


    homepageSections.push(
        newSection
    );

    unsavedSectionIds.add(
        draftId
    );


    /* Clear form */

    sectionNameInput.value =
        "";

    sectionTypeSelect.value =
        "";


    /* Open new section */

    expandedSectionId =
        draftId;


    renderSectionList();


    showToast(
        "Section draft ready — click Save to apply on homepage"
    );


    /* Scroll */

    requestAnimationFrame(()=>{

        const card =
            sectionList.querySelector(
                `[data-id="${draftId}"]`
            );

        card?.scrollIntoView({

            behavior:"smooth",

            block:"center"

        });

    });

}


/*==================================================
    DEFAULT SECTION
==================================================*/

function getDefaultSection(type){

    const design = {

        backgroundColor:"",

        titleColor:"",

        subtitleColor:"",

        padding:20,

        margin:0,

        borderRadius:0,

        width:"boxed",

        customWidth:1200

    };


    switch(type){

        case "heading":

            return {

                type,

                title:"Heading",

                subtitle:"",

                badge:"",

                ...design

            };


        case "spacer":

            return {

                type,

                height:40,

                background:"transparent",

                ...design

            };


        case "banner":

            return {

                type,

                title:"Banner",

                subtitle:"",

                slides:[],

                autoPlay:true,

                interval:5000,

                ...design

            };


        case "imageCarousel":

            return {

                type,

                title:"Gallery",

                subtitle:"",

                imageShape:"square",

                images:[],

                autoPlay:false,

                interval:5000,

                ...design

            };


        case "productCarousel":

            return {

                type,

                title:"Products",

                subtitle:"",

                filterType:"latest",

                categoryId:"",

                categoryType:"",

                tags:[],

                limit:10,

                autoPlay:false,

                interval:5000,

                viewAllLink:"",

                ...design

            };


        case "youtubeCarousel":

            return {

                type,

                title:"Videos",

                subtitle:"",

                videos:[],

                autoPlay:false,

                interval:5000,

                ...design

            };


        case "reviewCarousel":

            return {

                type,

                title:"Reviews",

                subtitle:"",

                reviews:[],

                autoPlay:true,

                interval:5000,

                limit:10,

                ...design

            };


        default:

            return {

                type,

                title:"Section",

                ...design

            };

    }

}


/*==================================================
    UPDATE SECTION (LOCAL ONLY UNTIL SAVE CLICKED)
==================================================*/

function handleSectionUpdate(
    updatedSection
){

    if(!updatedSection?.id){

        return;

    }


    const index =
        homepageSections.findIndex(
            item =>
                item.id ===
                updatedSection.id
        );


    if(index === -1){

        return;

    }


    const preserveDraft = isDraftSection(homepageSections[index]);

    const cleanData = {
        ...updatedSection
    };

    delete cleanData.id;

    cleanData.updatedAt =
        Date.now();


    homepageSections[index] = {

        id:updatedSection.id,

        ...cleanData,

        ...(preserveDraft ? { isNew: true } : {})

    };


    unsavedSectionIds.add(updatedSection.id);

    /*
        Do NOT rerender the entire section
        on every keystroke.

        Only update the title and unsaved indicator.
    */

    updateSectionCardTitle(
        homepageSections[index]
    );

    updateSectionSaveIndicator(
        homepageSections[index]
    );

}


/*==================================================
    SAVE SECTION TO DATABASE & APPLY TO HOMEPAGE
==================================================*/

async function saveSectionToHomepage(
    section
){

    if(!section?.id){

        return;

    }


    const index =
        homepageSections.findIndex(
            item =>
                item.id ===
                section.id
        );


    if(index === -1){

        return;

    }


    const target = homepageSections[index];
    const isDraft = isDraftSection(target);

    const payload = {
        ...target
    };

    delete payload.id;
    delete payload.isNew;

    payload.published = true;
    payload.updatedAt = Date.now();
    if(!payload.createdAt){
        payload.createdAt = Date.now();
    }
    payload.order = index + 1;


    showLoader(true);


    try{

        if(isDraft){

            const ref = await addDoc(
                collection(db, "homepageSections"),
                payload
            );

            const oldId = target.id;
            unsavedSectionIds.delete(oldId);

            homepageSections[index] = {
                id: ref.id,
                ...payload
            };

            if(expandedSectionId === oldId){
                expandedSectionId = ref.id;
            }

        } else {

            await updateDoc(
                doc(db, "homepageSections", target.id),
                payload
            );

            unsavedSectionIds.delete(target.id);

            homepageSections[index] = {
                id: target.id,
                ...payload
            };

        }


        renderSectionList();


        showToast(
            isDraft
            ? "Section created and applied to homepage"
            : "Section saved and applied to homepage"
        );

    }

    catch(error){

        console.error(
            "Save section error:",
            error
        );

        showToast(
            "Failed to save section",
            "error"
        );

    }

    finally{

        showLoader(false);

    }

}


/*==================================================
    UPDATE SAVE INDICATOR ON CARD + EDITOR
==================================================*/

function updateSectionSaveIndicator(
    section
){

    const card =
        sectionList.querySelector(
            `[data-id="${section.id}"]`
        );

    if(!card) return;

    const isDraft = isDraftSection(section);
    const isDirty = unsavedSectionIds.has(section.id);
    const info = sectionInfo[section.type];

    const typeEl = card.querySelector(".section-type");
    if(typeEl){
        typeEl.innerHTML = `
            <span>${info?.label || section.type}</span>
            ${
                isDraft
                ? `<span class="section-status-badge draft">Draft — Not Live</span>`
                : isDirty
                ? `<span class="section-status-badge unsaved">Unsaved Changes</span>`
                : ""
            }
        `;
    }

    const statusEl = card.querySelector("#editorSaveStatus");
    if(statusEl){
        statusEl.textContent = isDraft
            ? "Draft (Not Live)"
            : isDirty
            ? "Unsaved Changes"
            : "Saved";
        statusEl.className = `editor-save-status ${isDraft || isDirty ? "unsaved" : "saved"}`;
    }

    const saveBtn = card.querySelector("#saveSectionBtn");
    if(saveBtn){
        saveBtn.classList.toggle("has-changes", isDraft || isDirty);
    }

}


/*==================================================
    UPDATE CARD TITLE
==================================================*/

function updateSectionCardTitle(
    section
){

    const card =
        sectionList.querySelector(
            `[data-id="${section.id}"]`
        );

    if(!card) return;


    const title =
        card.querySelector(
            ".section-title"
        );

    if(!title) return;


    const info =
        sectionInfo[section.type];


    title.textContent =
        section.title ||
        info?.label ||
        section.type;

}


/*==================================================
    DELETE SECTION
==================================================*/

async function deleteSection(
    section
){

    if(!section) return;


    const confirmed =
        confirm(
            `Delete "${section.title || "this section"}"?`
        );


    if(!confirmed){

        return;

    }


    const isDraft = isDraftSection(section);


    if(isDraft){

        homepageSections =
            homepageSections.filter(
                item => item.id !== section.id
            );

        unsavedSectionIds.delete(section.id);

        if(expandedSectionId === section.id){
            expandedSectionId = null;
        }

        renderSectionList();

        showToast("Draft section removed");

        return;

    }


    showLoader(true);


    try{

        await deleteDoc(

            doc(
                db,
                "homepageSections",
                section.id
            )

        );


        homepageSections =
            homepageSections.filter(
                item =>
                    item.id !==
                    section.id
            );

        unsavedSectionIds.delete(section.id);


        await normalizeOrders();


        if(
            expandedSectionId ===
            section.id
        ){

            expandedSectionId =
                null;

        }


        renderSectionList();


        showToast(
            "Section deleted"
        );

    }

    catch(error){

        console.error(
            "Delete section error:",
            error
        );

        showToast(
            "Failed to delete section",
            "error"
        );

    }

    finally{

        showLoader(false);

    }

}


/*==================================================
    DUPLICATE SECTION (AS LOCAL DRAFT UNTIL SAVED)
==================================================*/

async function duplicateSection(
    section
){

    if(!section) return;


    const clone =
        structuredClone(
            section
        );


    delete clone.id;
    delete clone.isNew;


    clone.title =
        `${section.title || "Section"} Copy`;


    clone.order =
        homepageSections.length + 1;


    clone.createdAt =
        Date.now();


    clone.updatedAt =
        Date.now();


    clone.published =
        false;


    const draftId =
        `draft-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;


    const newSection = {

        id: draftId,

        isNew: true,

        ...clone

    };


    homepageSections.push(
        newSection
    );

    unsavedSectionIds.add(
        draftId
    );


    expandedSectionId =
        draftId;


    renderSectionList();


    showToast(
        "Section duplicated as draft — click Save to apply"
    );


    requestAnimationFrame(()=>{

        sectionList
            .querySelector(
                `[data-id="${draftId}"]`
            )
            ?.scrollIntoView({

                behavior:"smooth",

                block:"center"

            });

    });

}


/*==================================================
    MOVE SECTION
==================================================*/

async function moveSection(
    draggedId,
    targetId
){

    const fromIndex =
        homepageSections.findIndex(
            section =>
                section.id ===
                draggedId
        );


    const targetIndex =
        homepageSections.findIndex(
            section =>
                section.id ===
                targetId
        );


    if(
        fromIndex === -1 ||
        targetIndex === -1
    ){

        return;

    }


    const moved =
        homepageSections.splice(
            fromIndex,
            1
        )[0];


    homepageSections.splice(
        targetIndex,
        0,
        moved
    );


    await normalizeOrders();

}


/*==================================================
    NORMALIZE ORDERS
==================================================*/

async function normalizeOrders(){

    const updates = [];


    homepageSections.forEach(
        (section,index)=>{

            const newOrder =
                index + 1;


            section.order =
                newOrder;


            if(isDraftSection(section)){
                return;
            }


            updates.push(

                updateDoc(

                    doc(
                        db,
                        "homepageSections",
                        section.id
                    ),

                    {

                        order:newOrder,

                        updatedAt:Date.now()

                    }

                )

            );

        }
    );


    if(updates.length){
        await Promise.all(
            updates
        );
    }


    renderSectionList();

}


/*==================================================
    UPDATE SECTION COUNT
==================================================*/

function updateSectionCount(){

    const count =
        homepageSections.length;


    if(!sectionCount) return;


    sectionCount.textContent =
        `${count} ${
            count === 1
            ? "Section"
            : "Sections"
        }`;

}


/*==================================================
    PUBLISH ALL SECTIONS
==================================================*/

async function publishHomepage(){

    if(
        homepageSections.length === 0
    ){

        showToast(
            "Add at least one section first",
            "error"
        );

        return;

    }


    showLoader(true);


    try{

        for(let i = 0; i < homepageSections.length; i++){

            const section = homepageSections[i];
            const isDraft = isDraftSection(section);

            const payload = {
                ...section,
                order: i + 1,
                published: true,
                updatedAt: Date.now()
            };

            delete payload.id;
            delete payload.isNew;

            if(isDraft){

                const ref = await addDoc(
                    collection(db, "homepageSections"),
                    payload
                );

                const oldId = section.id;
                unsavedSectionIds.delete(oldId);

                homepageSections[i] = {
                    id: ref.id,
                    ...payload
                };

                if(expandedSectionId === oldId){
                    expandedSectionId = ref.id;
                }

            } else {

                await updateDoc(
                    doc(db, "homepageSections", section.id),
                    payload
                );

                unsavedSectionIds.delete(section.id);

                homepageSections[i] = {
                    id: section.id,
                    ...payload
                };

            }

        }


        renderSectionList();


        showToast(
            "All sections saved & published to homepage"
        );

    }

    catch(error){

        console.error(
            "Publish error:",
            error
        );

        showToast(
            "Failed to publish homepage",
            "error"
        );

    }

    finally{

        showLoader(false);

    }

}


/*==================================================
    TOAST
==================================================*/

function showToast(
    message,
    type="success"
){

    if(!toast) return;


    toastMessage.textContent =
        message;


    const icon =
        toast.querySelector("i");


    if(icon){

        icon.className =
            type === "error"
            ? "fa-solid fa-circle-exclamation"
            : "fa-solid fa-circle-check";

    }


    toast.classList.remove(
        "hidden"
    );


    requestAnimationFrame(()=>{

        toast.classList.add(
            "show"
        );

    });


    clearTimeout(
        showToast.timeout
    );


    showToast.timeout =
        setTimeout(()=>{

            toast.classList.remove(
                "show"
            );


            setTimeout(()=>{

                toast.classList.add(
                    "hidden"
                );

            },250);

        },2500);

}


/*==================================================
    LOADER
==================================================*/

function showLoader(
    show
){

    if(!loader) return;


    if(show){

        loader.classList.remove(
            "hidden"
        );

    }

    else{

        loader.classList.add(
            "hidden"
        );

    }

}


/*==================================================
    PUBLIC HELPERS
==================================================*/

export {

    loadSections,

    renderSectionList,

    createNewSection

};