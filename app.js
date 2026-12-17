/* Etiquetas de Transporte · Almacén
 * Sin configurar Supabase (config.js), los datos se guardan en localStorage del navegador.
 * Con Supabase, los datos están en una base de datos compartida con usuarios y roles (cloud.js).
 */
(function () {
  "use strict";

  const STORE_KEY = "etiquetas-transporte.v1";
  const app = document.getElementById("app");
  const { jsPDF } = window.jspdf;

  // ---------- Idioma ----------
  const LANGS = { es: "Español", en: "English", de: "Deutsch" };
  let lang = localStorage.getItem("etiquetas-transporte.lang") ||
    ((navigator.language || "es").slice(0, 2) in LANGS ? (navigator.language || "es").slice(0, 2) : "es");
  function t(key, ...args) {
    const str = (window.I18N[lang] && window.I18N[lang][key]) ?? window.I18N.es[key] ?? key;
    return str.replace(/\{(\d+)\}/g, (_, i) => args[i] ?? "");
  }
  function applyStatic() {
    document.documentElement.lang = lang;
    document.querySelectorAll("[data-i18n]").forEach((el) => { el.innerHTML = t(el.dataset.i18n); });
    document.querySelectorAll("[data-i18n-title]").forEach((el) => { el.title = t(el.dataset.i18nTitle); });
    document.title = t("appTitle").replace(/^\S+\s/, "");
    const sel = document.getElementById("lang");
    sel.innerHTML = Object.entries(LANGS).map(([k, v]) => `<option value="${k}">${v}</option>`).join("");
    sel.value = lang;
  }
  document.getElementById("lang").addEventListener("change", (e) => {
    lang = e.target.value; localStorage.setItem("etiquetas-transporte.lang", lang); applyStatic(); if (CLOUD) renderUserBox(); route();
  });

  // ---------- Datos ----------
  const CLOUD = !!(window.Cloud && window.Cloud.enabled);
  let db = CLOUD ? { shipments: [] } : load();
  let ready = !CLOUD;      // en modo nube: true cuando hay sesión, rol y datos
  let profiles = {};       // id -> perfil (para mostrar quién hizo qué)
  let current = null; // id del envío abierto
  let listFilter = "";

  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      const data = raw ? JSON.parse(raw) : null;
      if (data && Array.isArray(data.shipments)) return data;
    } catch (e) { console.error(e); }
    return { shipments: [] };
  }
  function save() {
    if (CLOUD) window.Cloud.schedulePush(db);
    else localStorage.setItem(STORE_KEY, JSON.stringify(db));
  }
  // Permisos: admin y almacén editan todo; el jefe de proyecto consulta y hace el retorno
  function canEdit() { return !CLOUD || ["admin", "almacen"].includes(window.Cloud.role); }
  function isAdmin() { return CLOUD && window.Cloud.role === "admin"; }
  function myName() { const me = CLOUD && window.Cloud.me; return me ? (me.full_name || me.email || "") : ""; }
  function who(id) { const p = id && profiles[id]; return p ? (p.full_name || p.email || "") : ""; }
  function fmtStamp(ts) { return ts ? fmtDate(String(ts).slice(0, 10)) + " " + String(new Date(ts).toTimeString()).slice(0, 5) : ""; }
  function uid() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); }
  function today() { return new Date().toISOString().slice(0, 10); }
  function find(id) { return db.shipments.find((s) => s.id === id); }

  function newItem() { return { id: uid(), qty: 1, description: "", ref: "", returned: null, note: "" }; }
  function newBox(n) { return { id: uid(), number: n, label: "", weight: "", items: [newItem()] }; }
  function newShipment() {
    return {
      id: uid(), createdAt: new Date().toISOString(),
      projectName: "", projectNumber: "", destination: "", address: "",
      projectManager: "", packer: myName(), date: today(), returnDate: "", notes: "",
      boxes: [newBox(1)],
    };
  }

  // Cantidades de retorno
  function itemsOf(s) { return s.boxes.flatMap((b) => b.items.filter(isFilled).map((it) => ({ box: b, it }))); }
  function isFilled(it) { return (it.description || "").trim() !== "" || (it.ref || "").trim() !== ""; }
  function qty(it) { const n = Number(it.qty); return isFinite(n) && n > 0 ? n : 0; }
  function returnedQty(it) { const n = Number(it.returned); return it.returned === null || it.returned === "" || !isFinite(n) ? 0 : n; }
  function missingQty(it) { return Math.max(0, qty(it) - returnedQty(it)); }
  function status(s) {
    const all = itemsOf(s);
    const anyReturn = all.some(({ it }) => it.returned !== null && it.returned !== "");
    if (!anyReturn) return { key: "sent", text: t("statusSent") };
    const missing = all.reduce((a, { it }) => a + missingQty(it), 0);
    return missing === 0 ? { key: "done", text: t("statusDone") } : { key: "partial", text: t("statusMissing", missing) };
  }

  // ---------- Utilidades UI ----------
  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function fmtDate(d) {
    if (!d) return "";
    const [y, m, day] = d.split("-");
    const sep = lang === "de" ? "." : "/";
    return day && m && y ? [day, m, y].join(sep) : d;
  }
  let toastTimer;
  function toast(msg) {
    let t = document.querySelector(".toast");
    if (!t) { t = document.createElement("div"); t.className = "toast"; document.body.appendChild(t); }
    t.textContent = msg; t.classList.add("show");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
  }
  function fileSafe(s) { return String(s || "").replace(/[^\w\-]+/g, "_").replace(/_+/g, "_").slice(0, 40); }
  function shipmentTitle(s) { return [s.projectNumber, s.projectName].filter(Boolean).join(" · ") || t("untitled"); }

  // ---------- Navegación ----------
  function route() {
    if (!ready) return;
    const h = location.hash.replace(/^#/, "");
    const [view, id] = h.split("/");
    if (view === "usuarios" && isAdmin()) {
      current = null; renderUsers();
    } else if ((view === "envio" || view === "retorno") && find(id)) {
      current = id;
      view === "envio" ? renderEditor() : renderReturn();
    } else {
      current = null;
      renderList();
    }
    window.scrollTo(0, 0);
  }
  window.addEventListener("hashchange", route);
  document.getElementById("go-home").addEventListener("click", (e) => { e.preventDefault(); location.hash = ""; });
  document.getElementById("btn-new").addEventListener("click", () => {
    if (!ready || !canEdit()) return;
    const s = newShipment(); db.shipments.unshift(s); save(); location.hash = "envio/" + s.id;
  });

  // ---------- Lista ----------
  function renderList() {
    const q = listFilter.toLowerCase();
    const rows = db.shipments.filter((s) =>
      !q || [s.projectName, s.projectNumber, s.destination, s.projectManager, s.packer].join(" ").toLowerCase().includes(q));
    app.innerHTML = migrationCard() + `
      <div class="card">
        <div class="row spread">
          <h2>${t("shipments")}</h2>
          <input class="search" id="search" placeholder="${t("searchPh")}" value="${esc(listFilter)}">
        </div>
        ${db.shipments.length === 0 ? `
          <div class="empty">
            <p>${t("noShipments")}</p>
            ${canEdit() ? `<button class="primary" id="empty-new">${t("createFirst")}</button>` : ""}
          </div>` : `
        <table>
          <thead><tr>
            <th>${t("colProjNo")}</th><th>${t("colProject")}</th><th>${t("colDestination")}</th><th>${t("colDate")}</th><th>${t("colBoxes")}</th><th>${t("colStatus")}</th><th class="act"></th>
          </tr></thead>
          <tbody>
            ${rows.map((s) => { const st = status(s); return `
              <tr class="clickable" data-open="${s.id}">
                <td><b>${esc(s.projectNumber)}</b></td>
                <td>${esc(s.projectName)}</td>
                <td>${esc(s.destination)}</td>
                <td>${esc(fmtDate(s.date))}</td>
                <td>${s.boxes.length}</td>
                <td><span class="badge ${st.key}">${esc(st.text)}</span></td>
                <td class="act" style="white-space:nowrap">${canEdit() ? `
                  <button class="small" data-dup="${s.id}" title="${t("duplicate")}">⧉</button>
                  <button class="small danger" data-del="${s.id}" title="${t("delete")}">✕</button>` : ""}
                </td>
              </tr>`; }).join("")}
          </tbody>
        </table>
        ${rows.length === 0 ? `<p class="muted">${t("noResults", esc(listFilter))}</p>` : ""}`}
      </div>`;

    const search = document.getElementById("search");
    search.addEventListener("input", () => {
      listFilter = search.value; renderList();
      const s2 = document.getElementById("search"); s2.focus(); s2.setSelectionRange(s2.value.length, s2.value.length);
    });
    bindMigration();
    const en = document.getElementById("empty-new");
    if (en) en.addEventListener("click", () => document.getElementById("btn-new").click());

    app.querySelectorAll("[data-open]").forEach((tr) =>
      tr.addEventListener("click", () => { location.hash = "envio/" + tr.dataset.open; }));
    app.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", (e) => {
      e.stopPropagation();
      const s = find(b.dataset.del);
      if (confirm(t("confirmDelete", shipmentTitle(s)))) {
        db.shipments = db.shipments.filter((x) => x !== s); save(); renderList();
      }
    }));
    app.querySelectorAll("[data-dup]").forEach((b) => b.addEventListener("click", (e) => {
      e.stopPropagation();
      const s = JSON.parse(JSON.stringify(find(b.dataset.dup)));
      s.id = uid(); s.createdAt = new Date().toISOString(); s.date = today(); s.returnDate = "";
      s.boxes.forEach((bx) => { bx.id = uid(); bx.items.forEach((it) => { it.id = uid(); it.returned = null; it.note = ""; delete it._returnedBy; delete it._returnedAt; }); });
      delete s._meta; if (CLOUD) s.packer = s.packer || myName();
      db.shipments.unshift(s); save(); location.hash = "envio/" + s.id; toast(t("duplicated"));
    }));
  }

  // ---------- Editor ----------
  const FIELDS = [
    ["projectName", "f_projectName", true],
    ["projectNumber", "f_projectNumber", true],
    ["destination", "f_destination", true],
    ["address", "f_address", false],
    ["projectManager", "f_projectManager", true],
    ["packer", "f_packer", true],
    ["date", "f_date", true, "date"],
  ];

  function renderEditor() {
    const s = find(current);
    app.innerHTML = `
      <div class="toolbar row spread">
        <button data-nav="">${t("back")}</button>
        <div class="row">
          <select id="label-size" title="${t("labelSize")}">
            ${Object.keys(LABEL_SIZES).map((k) => `<option value="${k}">${t("size_" + k)}</option>`).join("")}
          </select>
          <button class="primary" id="btn-print-labels" title="${t("printLabelsTitle")}">${t("printLabels")}</button>
          <button id="btn-labels" title="${t("labelsPdfTitle")}">${t("labelsPdf")}</button>
          <button class="primary" id="btn-manifest">${t("manifestBtn")}</button>
          <button id="btn-return">${t("returnBtn")}</button>
        </div>
      </div>
      <div class="muted" id="print-help" style="margin:0 0 10px;font-size:13px">
        ${t("printHelp")}
        <div class="row cal" style="margin-top:6px">
          <b>${t("calTitle")}:</b>
          <label>${t("calMargin")} <input type="number" step="0.5" min="0" data-cal="margin"> mm</label>
          <label>${t("calDx")} <input type="number" step="0.5" data-cal="dx"> mm</label>
          <label>${t("calDy")} <input type="number" step="0.5" data-cal="dy"> mm</label>
        </div>
      </div>
      <details class="card company" style="padding:10px 16px">
        <summary><b>${t("companyTitle")}</b> <span class="muted">· ${t("companyHelp")}</span></summary>
        <div class="grid" style="margin-top:10px">
          <div class="field"><label>${t("companyName")}</label><input data-company="name"></div>
          <div class="field"><label>${t("companySub")}</label><input data-company="sub"></div>
          <div class="field"><label>${t("companyWeb")}</label><input data-company="web" placeholder="www.…"></div>
          <div class="field"><label>${t("companyPhone")}</label><input data-company="phone" placeholder="+49 …"></div>
          <div class="field wide">
            <label>${t("companyLogo")}</label>
            <div class="row">
              <img id="logo-prev" alt="" style="max-height:40px;max-width:200px;display:none;border:1px solid var(--line)">
              <label class="button">${t("logoUpload")}<input type="file" id="logo-file" accept="image/png,image/jpeg" hidden></label>
              <button id="logo-del" class="small danger">${t("logoRemove")}</button>
              <button id="logo-reset" class="small">${t("logoReset")}</button>
              <span class="muted" style="font-size:13px">${t("logoHint")}</span>
            </div>
          </div>
        </div>
      </details>

      <div class="card">
        <h2>${t("shipmentData")}</h2>
        ${s._meta ? `<p class="muted meta">${[
          s._meta.createdBy ? t("createdBy", esc(who(s._meta.createdBy)), esc(fmtStamp(s.createdAt))) : "",
          s._meta.updatedBy ? t("updatedBy", esc(who(s._meta.updatedBy)), esc(fmtStamp(s._meta.updatedAt))) : "",
        ].filter(Boolean).join(" · ")}</p>` : ""}
        <div class="grid">
          ${FIELDS.map(([k, label, req, type]) => `
            <div class="field">
              <label class="${req ? "req" : ""}" for="f-${k}">${t(label)}</label>
              <input id="f-${k}" data-field="${k}" type="${type || "text"}" value="${esc(s[k])}">
            </div>`).join("")}
          <div class="field wide">
            <label for="f-notes">${t("f_notes")}</label>
            <textarea id="f-notes" data-field="notes" rows="2">${esc(s.notes)}</textarea>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="row spread">
          <h2>${t("boxesAndMaterial")} (${s.boxes.length} ${s.boxes.length === 1 ? t("box1") : t("boxN")})</h2>
          <button id="add-box">${t("addBox")}</button>
        </div>
        ${s.boxes.map((b, bi) => `
          <div class="box" data-box="${b.id}">
            <div class="box-head">
              <span class="tag">${t("BOX")} ${bi + 1} / ${s.boxes.length}</span>
              <input data-boxfield="label" placeholder="${t("boxDescPh")}" value="${esc(b.label)}" style="flex:1;min-width:180px">
              <input data-boxfield="weight" placeholder="${t("weightPh")}" value="${esc(b.weight)}" style="width:110px">
              <button class="small" data-boxup="${b.id}" title="${t("up")}" ${bi === 0 ? "disabled" : ""}>↑</button>
              <button class="small" data-boxdown="${b.id}" title="${t("down")}" ${bi === s.boxes.length - 1 ? "disabled" : ""}>↓</button>
              <button class="small danger" data-delbox="${b.id}">${t("deleteBox")}</button>
            </div>
            <table>
              <thead><tr><th class="num">${t("colQty")}</th><th>${t("colDesc")}</th><th style="width:28%">${t("colRefSerial")}</th><th class="act"></th></tr></thead>
              <tbody>
                ${b.items.map((it) => `
                  <tr data-item="${it.id}">
                    <td class="num"><input type="number" min="0" step="any" data-itemfield="qty" value="${esc(it.qty)}"></td>
                    <td><input type="text" data-itemfield="description" value="${esc(it.description)}" placeholder="${t("descPh")}"></td>
                    <td><input type="text" data-itemfield="ref" value="${esc(it.ref)}"></td>
                    <td class="act"><button class="small danger" data-delitem="${it.id}" title="${t("removeLine")}">✕</button></td>
                  </tr>`).join("")}
              </tbody>
            </table>
            <div class="row" style="margin-top:8px">
              <button class="small" data-additem="${b.id}">${t("addMaterial")}</button>
              <span class="muted" style="font-size:13px">${t("tip")}</span>
            </div>
          </div>`).join("")}
      </div>`;

    bindEditor(s);
    if (!canEdit()) {
      app.querySelectorAll("[data-field],[data-boxfield],[data-itemfield],[data-company]").forEach((el) => { el.disabled = true; });
      app.querySelectorAll("#add-box,[data-additem],[data-delitem],[data-delbox],[data-boxup],[data-boxdown],#logo-del,#logo-reset,#logo-file")
        .forEach((el) => { (el.id === "logo-file" ? el.parentElement : el).style.display = "none"; });
    }
  }

  function bindEditor(s) {
    app.querySelector("[data-nav]").addEventListener("click", () => { location.hash = ""; });
    const sizeSel = document.getElementById("label-size");
    sizeSel.value = localStorage.getItem(STORE_KEY + ".labelSize") || "102x102";
    if (!sizeSel.value) sizeSel.value = "102x102";
    const syncHelp = () => { document.getElementById("print-help").style.display = THERMAL[sizeSel.value] ? "" : "none"; };
    syncHelp(); sizeSel.addEventListener("change", syncHelp);
    const comp = getCompany();
    app.querySelectorAll("[data-company]").forEach((inp) => {
      inp.value = comp[inp.dataset.company] || "";
      inp.addEventListener("input", () => { const c = getCompany(); c[inp.dataset.company] = inp.value; saveCompany(c); });
    });
    const prev = document.getElementById("logo-prev");
    const showLogo = () => { const c = getCompany(); const l = c.logo || (c.useDefaultLogo !== false ? window.DEFAULT_LOGO : ""); prev.src = l || ""; prev.style.display = l ? "" : "none"; };
    showLogo();
    document.getElementById("logo-file").addEventListener("change", (e) => {
      const f = e.target.files[0]; e.target.value = ""; if (!f) return;
      const img = new Image();
      img.onload = () => {
        // reducir y pasar a PNG en escala de grises para la impresora térmica
        const sc = Math.min(1, 800 / img.width);
        const cv = document.createElement("canvas"); cv.width = Math.round(img.width * sc); cv.height = Math.round(img.height * sc);
        const cx = cv.getContext("2d"); cx.fillStyle = "#fff"; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(img, 0, 0, cv.width, cv.height);
        const c = getCompany(); c.logo = cv.toDataURL("image/png"); c.useDefaultLogo = true; saveCompany(c); showLogo(); URL.revokeObjectURL(img.src);
      };
      img.src = URL.createObjectURL(f);
    });
    document.getElementById("logo-del").addEventListener("click", () => {
      const c = getCompany(); if (c.logo) c.logo = ""; else c.useDefaultLogo = false; saveCompany(c); showLogo();
    });
    document.getElementById("logo-reset").addEventListener("click", () => { const c = getCompany(); c.logo = ""; c.useDefaultLogo = true; saveCompany(c); showLogo(); });
    const cal = getCal();
    app.querySelectorAll("[data-cal]").forEach((inp) => {
      inp.value = cal[inp.dataset.cal];
      inp.addEventListener("input", () => {
        const c = getCal(); c[inp.dataset.cal] = Number(inp.value) || 0; localStorage.setItem(CAL_KEY, JSON.stringify(c));
      });
    });
    sizeSel.addEventListener("change", () => localStorage.setItem(STORE_KEY + ".labelSize", sizeSel.value));

    app.querySelectorAll("[data-field]").forEach((inp) => inp.addEventListener("input", () => { s[inp.dataset.field] = inp.value; save(); }));

    app.querySelectorAll("[data-box]").forEach((boxEl) => {
      const box = s.boxes.find((b) => b.id === boxEl.dataset.box);
      boxEl.querySelectorAll("[data-boxfield]").forEach((inp) =>
        inp.addEventListener("input", () => { box[inp.dataset.boxfield] = inp.value; save(); }));
      boxEl.querySelectorAll("[data-item]").forEach((tr) => {
        const it = box.items.find((i) => i.id === tr.dataset.item);
        tr.querySelectorAll("[data-itemfield]").forEach((inp) => {
          inp.addEventListener("input", () => { it[inp.dataset.itemfield] = inp.value; save(); });
          inp.addEventListener("keydown", (e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (box.items[box.items.length - 1] === it) addItem(box, inp.dataset.itemfield);
              else {
                const next = tr.nextElementSibling;
                if (next) next.querySelector(`[data-itemfield="${inp.dataset.itemfield}"]`).focus();
              }
            }
          });
        });
      });
    });

    function addItem(box, focusField) {
      const it = newItem(); box.items.push(it); save(); renderEditor();
      const el = app.querySelector(`[data-item="${it.id}"] [data-itemfield="${focusField || "description"}"]`);
      if (el) el.focus();
    }

    app.querySelectorAll("[data-additem]").forEach((b) => b.addEventListener("click", () =>
      addItem(s.boxes.find((x) => x.id === b.dataset.additem), "description")));
    app.querySelectorAll("[data-delitem]").forEach((b) => b.addEventListener("click", () => {
      s.boxes.forEach((bx) => { bx.items = bx.items.filter((i) => i.id !== b.dataset.delitem); });
      save(); renderEditor();
    }));
    document.getElementById("add-box").addEventListener("click", () => {
      const bx = newBox(s.boxes.length + 1); s.boxes.push(bx); save(); renderEditor();
      const el = app.querySelector(`[data-box="${bx.id}"] [data-itemfield="description"]`); if (el) el.focus();
    });
    app.querySelectorAll("[data-delbox]").forEach((b) => b.addEventListener("click", () => {
      const bx = s.boxes.find((x) => x.id === b.dataset.delbox);
      if (bx.items.some(isFilled) && !confirm(t("confirmDeleteBox"))) return;
      s.boxes = s.boxes.filter((x) => x !== bx); save(); renderEditor();
    }));
    const move = (id, d) => {
      const i = s.boxes.findIndex((x) => x.id === id); const j = i + d;
      if (j < 0 || j >= s.boxes.length) return;
      [s.boxes[i], s.boxes[j]] = [s.boxes[j], s.boxes[i]]; save(); renderEditor();
    };
    app.querySelectorAll("[data-boxup]").forEach((b) => b.addEventListener("click", () => move(b.dataset.boxup, -1)));
    app.querySelectorAll("[data-boxdown]").forEach((b) => b.addEventListener("click", () => move(b.dataset.boxdown, 1)));

    document.getElementById("btn-labels").addEventListener("click", () => { if (validate(s)) pdfLabels(s, sizeSel.value, "download"); });
    document.getElementById("btn-print-labels").addEventListener("click", () => { if (validate(s)) pdfLabels(s, sizeSel.value, "print"); });
    document.getElementById("btn-manifest").addEventListener("click", () => { if (validate(s)) pdfManifest(s, sizeSel.value); });
    document.getElementById("btn-return").addEventListener("click", () => { location.hash = "retorno/" + s.id; });
  }

  function validate(s) {
    const missing = FIELDS.filter(([k, , req]) => req && !String(s[k] || "").trim()).map(([, l]) => t(l));
    if (s.boxes.length === 0) missing.push(t("atLeastBox"));
    else if (!itemsOf(s).length) missing.push(t("atLeastItem"));
    if (missing.length) {
      return confirm(t("missingData") + "\n• " + missing.join("\n• ") + "\n\n" + t("genAnyway"));
    }
    return true;
  }

  // ---------- Control de retorno ----------
  function renderReturn() {
    const s = find(current);
    const all = itemsOf(s);
    const sent = all.reduce((a, { it }) => a + qty(it), 0);
    const ret = all.reduce((a, { it }) => a + Math.min(qty(it), returnedQty(it)), 0);
    const miss = all.reduce((a, { it }) => a + missingQty(it), 0);
    const missLines = all.filter(({ it }) => missingQty(it) > 0).length;

    app.innerHTML = `
      <div class="toolbar row spread">
        <button data-nav="envio/${s.id}">${t("backShipment")}</button>
        <div class="row">
          <button id="all-ok">${t("markAll")}</button>
          <button id="all-reset">${t("resetCount")}</button>
          <button class="primary" id="btn-report">${t("returnReportBtn")}</button>
        </div>
      </div>

      <div class="card">
        <h2>${t("returnControl")} · ${esc(shipmentTitle(s))}</h2>
        <p class="muted" style="margin-top:-6px">${t("returnSub", esc(s.destination), esc(fmtDate(s.date)), esc(s.projectManager))}</p>
        ${s._meta && s._meta.returnCheckedBy ? `<p class="muted meta">${t("returnCheckedBy", esc(who(s._meta.returnCheckedBy)), esc(fmtStamp(s._meta.returnCheckedAt)))}</p>` : ""}
        <div class="grid" style="margin-bottom:12px">
          <div class="field"><label for="f-returnDate">${t("returnDate")}</label>
            <input id="f-returnDate" type="date" value="${esc(s.returnDate)}"></div>
          <div class="field"><label for="f-returnBy">${t("checkedBy")}</label>
            <input id="f-returnBy" type="text" value="${esc(s.returnBy || "")}"></div>
        </div>
        <div class="stats">
          <div class="stat"><span class="muted">${t("unitsSent")}</span><b>${sent}</b></div>
          <div class="stat ok"><span class="muted">${t("unitsReturned")}</span><b>${ret}</b></div>
          <div class="stat ${miss ? "bad" : "ok"}"><span class="muted">${t("unitsMissing")}</span><b>${miss}</b></div>
          <div class="stat ${missLines ? "bad" : "ok"}"><span class="muted">${t("linesMissing")}</span><b>${missLines}</b></div>
        </div>
      </div>

      <div class="card">
        <p class="muted" style="margin-top:0">${t("returnHelp")}</p>
        ${s.boxes.map((b, bi) => {
          const items = b.items.filter(isFilled);
          if (!items.length) return "";
          return `
          <h3 style="margin:14px 0 6px">${t("Box")} ${bi + 1} / ${s.boxes.length}${b.label ? " · " + esc(b.label) : ""}</h3>
          <table>
            <thead><tr><th class="act">${t("ok")}</th><th>${t("colMaterial")}</th><th>${t("colRef")}</th><th class="num">${t("colSent")}</th><th class="num">${t("colReturned")}</th><th class="num">${t("colMissing")}</th><th>${t("colNote")}</th></tr></thead>
            <tbody>
              ${items.map((it) => {
                const counted = it.returned !== null && it.returned !== "";
                const m = missingQty(it);
                return `
                <tr data-item="${it.id}" class="${counted ? (m ? "missing" : "complete") : ""}">
                  <td class="act"><input type="checkbox" data-ok ${counted && !m ? "checked" : ""}></td>
                  <td>${esc(it.description)}${counted && it._returnedBy ? `<div class="muted who">✓ ${esc(who(it._returnedBy))} · ${esc(fmtStamp(it._returnedAt))}</div>` : ""}</td>
                  <td>${esc(it.ref)}</td>
                  <td class="num">${qty(it)}</td>
                  <td class="num"><input type="number" min="0" step="any" data-ret value="${counted ? esc(it.returned) : ""}" placeholder="0"></td>
                  <td class="num"><b style="color:${m ? "var(--bad)" : "var(--ok)"}">${m}</b></td>
                  <td><input type="text" data-note value="${esc(it.note)}" placeholder="${t("notePh")}"></td>
                </tr>`; }).join("")}
            </tbody>
          </table>`; }).join("")}
        ${all.length === 0 ? `<p class="empty">${t("noMaterial")}</p>` : ""}
      </div>`;

    app.querySelector("[data-nav]").addEventListener("click", (e) => { location.hash = e.target.dataset.nav; });
    document.getElementById("f-returnDate").addEventListener("input", (e) => { s.returnDate = e.target.value; save(); });
    document.getElementById("f-returnBy").addEventListener("input", (e) => { s.returnBy = e.target.value; save(); });

    const byId = {}; all.forEach(({ it }) => { byId[it.id] = it; });
    app.querySelectorAll("tr[data-item]").forEach((tr) => {
      const it = byId[tr.dataset.item];
      tr.querySelector("[data-ok]").addEventListener("change", (e) => {
        it.returned = e.target.checked ? qty(it) : null; stampReturn(it); touchReturnDate(s); save(); renderReturnKeepScroll();
      });
      tr.querySelector("[data-ret]").addEventListener("change", (e) => {
        it.returned = e.target.value === "" ? null : e.target.value; stampReturn(it); touchReturnDate(s); save(); renderReturnKeepScroll();
      });
      tr.querySelector("[data-note]").addEventListener("input", (e) => { it.note = e.target.value; save(); });
    });
    document.getElementById("all-ok").addEventListener("click", () => {
      all.forEach(({ it }) => { it.returned = qty(it); stampReturn(it); }); touchReturnDate(s); save(); renderReturnKeepScroll();
    });
    document.getElementById("all-reset").addEventListener("click", () => {
      if (!confirm(t("confirmReset"))) return;
      all.forEach(({ it }) => { it.returned = null; stampReturn(it); }); save(); renderReturnKeepScroll();
    });
    document.getElementById("btn-report").addEventListener("click", () => pdfReturn(s));
  }
  // Quién contó cada línea (se ve al momento; la base de datos lo registra igual por su cuenta)
  function stampReturn(it) {
    if (!CLOUD || !window.Cloud.me) return;
    if (it.returned === null || it.returned === "") { delete it._returnedBy; delete it._returnedAt; }
    else { it._returnedBy = window.Cloud.me.id; it._returnedAt = new Date().toISOString(); }
  }
  function touchReturnDate(s) {
    if (!s.returnDate) s.returnDate = today();
    if (!s.returnBy && myName()) s.returnBy = myName();
  }
  function renderReturnKeepScroll() { const y = window.scrollY; renderReturn(); window.scrollTo(0, y); }

  // ---------- PDF ----------
  const LABEL_SIZES = { "102x102": [102, 102], a4: [210, 297], a5: [148, 210], a6: [105, 148], "100x150": [100, 150] };
  const THERMAL = { "102x102": true, "100x150": true };

  // Ajuste de impresión (calibración) guardado en el navegador
  const CAL_KEY = STORE_KEY + ".labelCal";
  function getCal() {
    try { return Object.assign({ margin: 2, dx: 0, dy: 0 }, JSON.parse(localStorage.getItem(CAL_KEY) || "{}")); }
    catch (e) { return { margin: 2, dx: 0, dy: 0 }; }
  }

  // Datos de la empresa para el pie de etiqueta (logo, web, teléfono)
  const COMPANY_KEY = STORE_KEY + ".company";
  const COMPANY_DEFAULT = { name: "mu&te", sub: "PRODUCTIONS", web: "www.mu-te.de", phone: "+49 711 25 25 92 00", logo: "" };
  let companyCloud = null; // en modo nube: ajustes compartidos por todos
  function getCompany() {
    if (CLOUD && companyCloud) return Object.assign({}, COMPANY_DEFAULT, companyCloud);
    try { return Object.assign({}, COMPANY_DEFAULT, JSON.parse(localStorage.getItem(COMPANY_KEY) || "{}")); }
    catch (e) { return Object.assign({}, COMPANY_DEFAULT); }
  }
  let companyTimer;
  function saveCompany(c) {
    try { localStorage.setItem(COMPANY_KEY, JSON.stringify(c)); } catch (e) { console.error(e); }
    if (CLOUD && canEdit()) {
      companyCloud = c;
      clearTimeout(companyTimer);
      companyTimer = setTimeout(() => window.Cloud.saveSetting("company", c).catch((e) => { console.error(e); toast(t("saveError")); }), 800);
    }
  }

  // Pie: logo abajo a la izquierda, web y teléfono abajo a la derecha. Devuelve la altura usada.
  function drawCompanyFooter(doc, X0, Y0, BW, BH, k) {
    const c = getCompany();
    const bottom = Y0 + BH;
    const fh = 13 * k;
    const logo = c.logo || (c.useDefaultLogo !== false ? window.DEFAULT_LOGO : "");
    if (logo) {
      try {
        const props = doc.getImageProperties(logo);
        const maxW = BW * 0.42, maxH = 11.5 * k;
        let w = maxW, h = (props.height / props.width) * w;
        if (h > maxH) { h = maxH; w = (props.width / props.height) * h; }
        doc.addImage(logo, X0, bottom - h - 1 * k, w, h);
      } catch (e) { console.error(e); }
    } else if (c.name) {
      doc.setTextColor(0); doc.setFont("helvetica", "bold"); doc.setFontSize(21 * k);
      doc.text(c.name, X0, bottom - 5.2 * k);
      if (c.sub) {
        doc.setFont("helvetica", "normal"); doc.setFontSize(5.6 * k);
        doc.text(c.sub, X0 + 0.4 * k, bottom - 1.6 * k, { charSpace: 1.25 * k });
      }
    }
    doc.setFont("helvetica", "bold"); doc.setFontSize(7.2 * k); doc.setTextColor(0);
    const lines = [c.web, c.phone].filter(Boolean);
    lines.forEach((l, i) => doc.text(l, X0 + BW, bottom - 1.8 * k - (lines.length - 1 - i) * 3.6 * k, { align: "right" }));
    return fh;
  }

  // Etiqueta sencilla (como las de mu&te): sin marco, solo 3 líneas finas.
  function pdfLabels(s, sizeKey, mode) {
    const [W, H] = LABEL_SIZES[sizeKey] || LABEL_SIZES["102x102"];
    const cal = getCal();
    const doc = new jsPDF({ unit: "mm", format: [W, H], orientation: "portrait" });
    const k = Math.min(W / 100, 2);
    const m = Math.max(0, Number(cal.margin) || 0) + 4 * k; // margen blanco alrededor (sin marco)
    const X0 = m + (Number(cal.dx) || 0), Y0 = m + (Number(cal.dy) || 0);
    const BW = W - 2 * m, BH = H - 2 * m;
    const total = s.boxes.length;
    doc.setDrawColor(0); doc.setTextColor(0);
    const fit = (txt, w) => doc.splitTextToSize(String(txt || ""), w)[0] || "";

    function drawHeader(bi, b, cont) {
      let y = Y0 + 5 * k;
      const boxTxt = `${t("BOX")} ${bi + 1} / ${total}`;
      doc.setFont("helvetica", "bold"); doc.setFontSize(10 * k);
      const boxW = doc.getTextWidth(boxTxt);
      doc.text(boxTxt, X0 + BW, y, { align: "right" });
      const title = (b.label || s.projectName || shipmentTitle(s)) + (cont ? " " + t("continued") : "");
      // reducir la letra del título hasta que quepa (mín. 9 pt)
      let fs = 14 * k;
      doc.setFontSize(fs);
      while (fs > 9 * k && doc.getTextWidth(title) > BW - boxW - 4 * k) { fs -= 0.5 * k; doc.setFontSize(fs); }
      doc.text(fit(title, BW - boxW - 4 * k), X0, y);
      y += 4.2 * k;
      if (!cont) {
        doc.setFont("helvetica", "normal"); doc.setFontSize(7.2 * k);
        const info = [
          [s.projectNumber && `${t("colProjNo")} ${s.projectNumber}`, b.label ? s.projectName : ""].filter(Boolean).join(" · "),
          s.destination && `${t("colDestination")}: ${[s.destination, s.address].filter(Boolean).join(", ")}`,
          [s.projectManager && `${t("f_projectManager")}: ${s.projectManager}`, s.packer && `${t("f_packer")}: ${s.packer}`,
            fmtDate(s.date), b.weight && b.weight + " kg"].filter(Boolean).join(" · "),
        ].filter(Boolean);
        info.forEach((l) => { doc.text(fit(l, BW), X0, y); y += 3.3 * k; });
        y -= 1.2 * k;
      }
      doc.setLineWidth(0.2); doc.line(X0, y, X0 + BW, y);   // línea 1
      y += 5 * k;
      doc.setFont("helvetica", "bold"); doc.setFontSize(9 * k);
      doc.text(t("colContents"), X0, y);
      return y + 2.5 * k;
    }

    s.boxes.forEach((b, bi) => {
      if (bi > 0) doc.addPage([W, H], "portrait");
      const y = drawHeader(bi, b, false);
      const footH = drawCompanyFooter(doc, X0, Y0, BW, BH, k);
      const items = b.items.filter(isFilled);
      const hasRef = items.some((it) => (it.ref || "").trim());
      const head = hasRef ? [[t("colQtyShort"), t("colMaterial"), t("colRefShort")]] : [[t("colQtyShort"), t("colMaterial")]];
      const body = items.length ? items.map((it) => hasRef ? [String(qty(it)), it.description, it.ref] : [String(qty(it)), it.description])
        : [["", t("emptyBox")]];
      doc.autoTable({
        startY: y,
        margin: { left: X0, right: W - X0 - BW, top: Y0 + 18 * k, bottom: H - (Y0 + BH) + footH + 2 * k },
        tableWidth: BW,
        head, body,
        theme: "plain",
        styles: { fontSize: Math.min(8.2 * k, 12), cellPadding: { top: 0.6 * k, bottom: 0.6 * k, left: 0.8 * k, right: 0.8 * k },
          textColor: 0, lineWidth: 0, overflow: "linebreak" },
        // Cabecera con una línea arriba y otra abajo (líneas 2 y 3); filas sin líneas
        headStyles: { fontStyle: "bold", fontSize: Math.min(8 * k, 11), lineColor: 0, lineWidth: { top: 0.2, bottom: 0.2 },
          cellPadding: { top: 1.6 * k, bottom: 1.6 * k, left: 0.8 * k, right: 0.8 * k } },
        columnStyles: { 0: { cellWidth: 11 * k }, ...(hasRef ? { 2: { cellWidth: BW * 0.26 } } : {}) },
        willDrawPage: (d) => { if (d.pageNumber > 1) { drawHeader(bi, b, true); drawCompanyFooter(doc, X0, Y0, BW, BH, k); } },
      });
    });

    const name = `${t("file_labels")}_${fileSafe(s.projectNumber || s.projectName)}_${s.date || today()}.pdf`;
    if (mode === "print") {
      doc.autoPrint();
      const url = doc.output("bloburl");
      const w = window.open(url, "_blank");
      if (!w) { doc.save(name); toast(t("popupBlocked")); }
    } else {
      doc.save(name); toast(t("labelsDone"));
    }
  }

  function pdfHeader(doc, s, title) {
    const W = doc.internal.pageSize.getWidth();
    doc.setDrawColor(0); doc.setLineWidth(0.6); doc.line(14, 19, W - 14, 19);
    doc.setTextColor(0); doc.setFont("helvetica", "bold"); doc.setFontSize(16);
    doc.text(title, 14, 14);
    doc.setFontSize(10); doc.setFont("helvetica", "normal");
    doc.text(t("projectHdr", s.projectNumber || "—"), W - 14, 14, { align: "right" });
    doc.setTextColor(0);

    doc.autoTable({
      startY: 28,
      theme: "plain",
      styles: { fontSize: 10, cellPadding: 1.2 },
      columnStyles: { 0: { fontStyle: "bold", cellWidth: 42 }, 2: { fontStyle: "bold", cellWidth: 38 } },
      body: [
        [t("f_projectName"), s.projectName, t("h_projectNumber"), s.projectNumber],
        [t("colDestination"), s.destination, t("f_date"), fmtDate(s.date)],
        [t("f_projectManager"), s.projectManager, t("f_packer"), s.packer],
        ...(s.address ? [[t("h_address"), { content: s.address, colSpan: 3 }]] : []),
        ...(s.notes ? [[t("f_notes"), { content: s.notes, colSpan: 3 }]] : []),
      ],
    });
    return doc.lastAutoTable.finalY + 6;
  }

  function pdfFooter(doc, s) {
    const n = doc.getNumberOfPages();
    const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
    for (let i = 1; i <= n; i++) {
      doc.setPage(i); doc.setFontSize(8); doc.setTextColor(120);
      doc.text(`${shipmentTitle(s)} · ${t("generatedOn", fmtDate(today()))}`, 14, H - 8);
      doc.text(t("pageOf", i, n), W - 14, H - 8, { align: "right" });
    }
    doc.setTextColor(0);
  }

  function signatures(doc, y, labels) {
    const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
    if (y + 34 > H - 14) { doc.addPage(); y = 20; }
    const w = (W - 28 - 10 * (labels.length - 1)) / labels.length;
    labels.forEach((l, i) => {
      const x = 14 + i * (w + 10);
      doc.setFontSize(9); doc.setFont("helvetica", "bold"); doc.text(l, x, y);
      doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(110);
      doc.text(t("sigName"), x, y + 8); doc.text(t("sigSign"), x, y + 18); doc.text(t("sigDate"), x, y + 28);
      doc.setTextColor(0); doc.setLineWidth(0.2);
      [8, 18, 28].forEach((dy) => doc.line(x + 21, y + dy + 0.5, x + w, y + dy + 0.5));
    });
  }

  // Líneas verticales finas entre columnas (sin fondos, para ahorrar tinta)
  function vlines(d) {
    if (d.column.index > 0 && d.cell.colSpan === 1) {
      d.doc.setDrawColor(0); d.doc.setLineWidth(0.12);
      d.doc.line(d.cell.x, d.cell.y, d.cell.x, d.cell.y + d.cell.height);
    }
  }

  function outputPdf(doc, name, mode, doneMsg) {
    if (mode === "print") {
      doc.autoPrint();
      const w = window.open(doc.output("bloburl"), "_blank");
      if (!w) { doc.save(name); toast(t("popupBlocked")); }
    } else { doc.save(name); toast(doneMsg); }
  }

  function pdfManifest(s, sizeKey) {
    if (sizeKey && sizeKey !== "a4") return pdfManifestLabel(s, sizeKey);
    const doc = new jsPDF({ unit: "mm", format: "a4" });
    let y = pdfHeader(doc, s, t("manifestTitle"));
    const all = itemsOf(s);
    doc.setFontSize(10); doc.setFont("helvetica", "bold");
    doc.text(t("totalLine", s.boxes.length, s.boxes.length === 1 ? t("box1") : t("boxN"), all.length, all.reduce((a, { it }) => a + qty(it), 0)), 14, y);
    y += 4;

    const body = [];
    s.boxes.forEach((b, bi) => {
      body.push([{ content: `${t("BOX")} ${bi + 1} / ${s.boxes.length}${b.label ? " · " + b.label : ""}${b.weight ? " · " + b.weight + " kg" : ""}`, colSpan: 5,
        styles: { fontStyle: "bold", lineWidth: { top: 0.4, bottom: 0.2 } } }]);
      const items = b.items.filter(isFilled);
      if (!items.length) body.push(["", "", t("emptyBox"), "", ""]);
      items.forEach((it, ii) => body.push([`${bi + 1}.${ii + 1}`, String(qty(it)), it.description, it.ref, ""]));
    });
    doc.autoTable({
      startY: y,
      head: [["#", t("colQtyShort"), t("colDesc"), t("colRefSerial"), t("colReturned")]],
      body,
      theme: "plain",
      styles: { fontSize: 9, cellPadding: 1.6, textColor: 0, lineColor: 0, lineWidth: { bottom: 0.15 } },
      headStyles: { fontStyle: "bold", lineWidth: { bottom: 0.5 } },
      didDrawCell: vlines,
      columnStyles: { 0: { cellWidth: 12 }, 1: { cellWidth: 14, halign: "center" }, 3: { cellWidth: 45 }, 4: { cellWidth: 20 } },
      margin: { left: 14, right: 14, bottom: 16 },
    });
    signatures(doc, doc.lastAutoTable.finalY + 12, [t("sigPacked"), t("sigCarrier"), t("sigReceived")]);
    pdfFooter(doc, s);
    doc.save(`${t("file_manifest")}_${fileSafe(s.projectNumber || s.projectName)}_${s.date || today()}.pdf`);
    toast(t("manifestDone"));
  }

  // Albarán en formato etiqueta (p. ej. Zebra 102×102 mm): ocupa toda la etiqueta y sigue en las siguientes.
  function pdfManifestLabel(s, sizeKey) {
    const [W, H] = LABEL_SIZES[sizeKey] || LABEL_SIZES["102x102"];
    const cal = getCal();
    const doc = new jsPDF({ unit: "mm", format: [W, H], orientation: "portrait" });
    const k = Math.min(W / 100, 2);
    const m = Math.max(0, Number(cal.margin) || 0) + 3 * k;
    const X0 = m + (Number(cal.dx) || 0), Y0 = m + (Number(cal.dy) || 0);
    const BW = W - 2 * m, BH = H - 2 * m, P = 1.4 * k;
    const all = itemsOf(s);
    const small = (txt, x, y) => { doc.setFont("helvetica", "normal"); doc.setFontSize(5.4 * k); doc.setTextColor(70); doc.text(txt, x, y); doc.setTextColor(0); };
    const fit = (txt, w) => doc.splitTextToSize(String(txt || "—"), w)[0];
    const hline = () => {};
    const rule = (y) => { doc.setLineWidth(0.2); doc.line(X0, y, X0 + BW, y); };
    const vline = () => {};
    doc.setDrawColor(0); doc.setTextColor(0);

    function titleRow(cont) {
      const r = 8 * k, split = X0 + BW * 0.62;
      doc.setFont("helvetica", "bold"); doc.setFontSize(9.5 * k);
      doc.text(fit(t("manifestTitle") + (cont ? " " + t("continued") : ""), split - X0 - 2 * P), X0 + P, Y0 + r * 0.66);
      vline(split, Y0, Y0 + r);
      small(t("L_PROJECT"), split + P, Y0 + 2.6 * k);
      doc.setFont("helvetica", "bold"); doc.setFontSize(9.5 * k);
      doc.text(fit(s.projectNumber, X0 + BW - split - 2 * P), split + P, Y0 + r - 1.6 * k);
      rule(Y0 + r);
      return Y0 + r;
    }
    let y = titleRow(false);
    // Datos: 2 filas x 2 columnas + fila de 3
    const half = BW / 2;
    const cell = (label, val, x, yy, w, h) => {
      small(label, x + P, yy + 2.5 * k);
      doc.setFont("helvetica", "bold"); doc.setFontSize(7.6 * k);
      doc.text(fit(val, w - 2 * P), x + P, yy + h - 1.4 * k);
    };
    const rh = 7 * k;
    cell(t("f_projectName").toUpperCase(), s.projectName, X0, y, BW, rh); y += rh; hline(y);
    cell(t("L_DESTINATION"), [s.destination, s.address].filter(Boolean).join(" · "), X0, y, BW, rh); y += rh; hline(y);
    const c3 = BW / 3;
    [[t("L_PM_SHORT"), s.projectManager], [t("L_PACKER"), s.packer], [t("L_SHIPDATE"), fmtDate(s.date)]].forEach(([l, v], i) => {
      if (i) vline(X0 + i * c3, y, y + rh);
      cell(l, v, X0 + i * c3, y, c3, rh);
    });
    y += rh; hline(y);
    const totalTxt = t("totalLine", s.boxes.length, s.boxes.length === 1 ? t("box1") : t("boxN"), all.length, all.reduce((a, { it }) => a + qty(it), 0));
    doc.setFont("helvetica", "bold"); doc.setFontSize(6.8 * k);
    doc.text(fit(totalTxt, BW - 2 * P), X0 + P, y + 3.6 * k);
    y += 5.2 * k; hline(y);

    const body = [];
    s.boxes.forEach((b, bi) => {
      body.push([{ content: `${t("BOX")} ${bi + 1} / ${s.boxes.length}${b.label ? " · " + b.label : ""}${b.weight ? " · " + b.weight + " kg" : ""}`, colSpan: 5,
        styles: { fontStyle: "bold" } }]);
      const items = b.items.filter(isFilled);
      if (!items.length) body.push(["", "", t("emptyBox"), "", ""]);
      items.forEach((it, ii) => body.push([`${bi + 1}.${ii + 1}`, String(qty(it)), it.description, it.ref, ""]));
    });
    const contTop = Y0 + 8 * k;
    doc.autoTable({
      startY: y,
      margin: { left: X0, right: W - X0 - BW, top: contTop, bottom: H - (Y0 + BH) + 0.01 },
      tableWidth: BW,
      head: [["#", t("colQtyShort"), t("colDesc"), t("colRefShort"), "✓"]],
      body,
      theme: "plain",
      styles: { fontSize: Math.min(6.8 * k, 10), cellPadding: { top: 0.8 * k, bottom: 0.8 * k, left: P, right: P },
        textColor: 0, lineColor: 0, lineWidth: 0, overflow: "linebreak", valign: "middle" },
      headStyles: { fontStyle: "bold", fontSize: Math.min(6 * k, 9), lineWidth: { top: 0.2, bottom: 0.2 } },
      columnStyles: { 0: { cellWidth: 8 * k }, 1: { cellWidth: 11.5 * k, halign: "center" }, 3: { cellWidth: BW * 0.24 }, 4: { cellWidth: 7 * k } },
      didParseCell: (d) => { if (d.section === "head" && d.column.index === 4) d.cell.text = ["OK"]; },
      didDrawPage: (d) => { if (d.pageNumber > 1) titleRow(true); },
    });
    // Firmas compactas: Verpackt von | Empfangen
    let ys = doc.lastAutoTable.finalY;
    const sigH = 15 * k;
    if (ys + sigH > Y0 + BH - 0.5) { doc.addPage([W, H], "portrait"); ys = titleRow(true); }
    const sy = Y0 + BH - sigH; // pegadas al pie de la etiqueta
    [t("sigPacked"), t("sigReceived")].forEach((l, i) => {
      const x = X0 + i * half;
      if (i) vline(x, sy, Y0 + BH);
      doc.setFont("helvetica", "bold"); doc.setFontSize(6.2 * k); doc.text(l, x + P, sy + 3 * k);
      small(t("sigName"), x + P, sy + 8 * k); small(t("sigSign"), x + P, sy + 13 * k);
      doc.setLineWidth(0.12);
      doc.line(x + P + 13 * k, sy + 8.2 * k, x + half - P, sy + 8.2 * k);
      doc.line(x + P + 13 * k, sy + 13.2 * k, x + half - P, sy + 13.2 * k);
    });
    // Nº de página en cada etiqueta
    const n = doc.getNumberOfPages();
    for (let i = 1; i <= n; i++) {
      doc.setPage(i); doc.setFont("helvetica", "normal"); doc.setFontSize(5 * k); doc.setTextColor(90);
      doc.text(t("pageOf", i, n), X0 + BW - P, Y0 + 2.6 * k, { align: "right" });
      doc.setTextColor(0);
    }
    outputPdf(doc, `${t("file_manifest")}_${fileSafe(s.projectNumber || s.projectName)}_${s.date || today()}.pdf`, "download", t("manifestDone"));
  }

  function pdfReturn(s) {
    const doc = new jsPDF({ unit: "mm", format: "a4" });
    let y = pdfHeader(doc, s, t("returnTitle"));
    const all = itemsOf(s);
    const sent = all.reduce((a, { it }) => a + qty(it), 0);
    const miss = all.reduce((a, { it }) => a + missingQty(it), 0);
    const missing = all.filter(({ it }) => missingQty(it) > 0);

    doc.autoTable({
      startY: y, theme: "plain", styles: { fontSize: 10, cellPadding: 1.2 },
      columnStyles: { 0: { fontStyle: "bold", cellWidth: 42 }, 2: { fontStyle: "bold", cellWidth: 38 } },
      body: [
        [t("returnDate"), fmtDate(s.returnDate) || "—", t("checkedBy"), s.returnBy || "—"],
        [t("unitsSent"), String(sent), t("unitsReturned"), String(sent - miss)],
        [{ content: t("unitsMissing"), styles: { textColor: miss ? [198, 40, 40] : [26, 127, 55] } },
          { content: String(miss), styles: { fontStyle: "bold", textColor: miss ? [198, 40, 40] : [26, 127, 55] } },
          t("statusLbl"), miss ? t("INCOMPLETE") : t("COMPLETE")],
      ],
    });
    y = doc.lastAutoTable.finalY + 6;

    doc.setFont("helvetica", "bold"); doc.setFontSize(12);
    doc.setTextColor(miss ? 198 : 26, miss ? 40 : 127, miss ? 40 : 55);
    doc.text(miss ? t("missingHeader", missing.length) : t("noneMissing"), 14, y);
    doc.setTextColor(0);
    y += 3;
    if (missing.length) {
      doc.autoTable({
        startY: y,
        head: [[t("Box"), t("colMaterial"), t("colRef"), t("colSent"), t("colReturned"), t("colMissing"), t("colNote")]],
        body: missing.map(({ box, it }) => [String(s.boxes.indexOf(box) + 1), it.description, it.ref, String(qty(it)), String(returnedQty(it)), String(missingQty(it)), it.note || ""]),
        theme: "plain",
        styles: { fontSize: 9, cellPadding: 1.5, textColor: 0, lineColor: 0, lineWidth: { bottom: 0.15 } },
        headStyles: { fontStyle: "bold", textColor: [198, 40, 40], lineWidth: { bottom: 0.5 }, lineColor: [198, 40, 40] },
        didDrawCell: vlines,
        columnStyles: { 0: { cellWidth: 12, halign: "center" }, 3: { cellWidth: 16, halign: "center" }, 4: { cellWidth: 17, halign: "center" }, 5: { cellWidth: 13, halign: "center", fontStyle: "bold" } },
        margin: { left: 14, right: 14, bottom: 16 },
      });
      y = doc.lastAutoTable.finalY + 8;
    } else y += 6;

    if (y > doc.internal.pageSize.getHeight() - 50) { doc.addPage(); y = 20; }
    doc.setFont("helvetica", "bold"); doc.setFontSize(12); doc.text(t("detail"), 14, y); y += 3;
    const body = [];
    s.boxes.forEach((b, bi) => {
      const items = b.items.filter(isFilled);
      if (!items.length) return;
      body.push([{ content: `${t("BOX")} ${bi + 1} / ${s.boxes.length}${b.label ? " · " + b.label : ""}`, colSpan: 6, styles: { fontStyle: "bold", lineWidth: { top: 0.4, bottom: 0.2 } } }]);
      items.forEach((it) => {
        const m = missingQty(it);
        body.push([it.description, it.ref, String(qty(it)), String(returnedQty(it)),
          { content: m ? String(m) : t("ok"), styles: { textColor: m ? [198, 40, 40] : [26, 127, 55], fontStyle: "bold" } }, it.note || ""]);
      });
    });
    doc.autoTable({
      startY: y,
      head: [[t("colMaterial"), t("colRef"), t("colSent"), t("colReturned"), t("colMissing"), t("colNote")]],
      body, theme: "plain",
      styles: { fontSize: 9, cellPadding: 1.5, textColor: 0, lineColor: 0, lineWidth: { bottom: 0.15 } },
      headStyles: { fontStyle: "bold", lineWidth: { bottom: 0.5 } },
      didDrawCell: vlines,
      columnStyles: { 2: { cellWidth: 16, halign: "center" }, 3: { cellWidth: 17, halign: "center" }, 4: { cellWidth: 13, halign: "center" } },
      margin: { left: 14, right: 14, bottom: 16 },
    });
    signatures(doc, doc.lastAutoTable.finalY + 12, [t("checkedBy"), t("f_projectManager")]);
    pdfFooter(doc, s);
    doc.save(`${t("file_return")}_${fileSafe(s.projectNumber || s.projectName)}_${s.returnDate || today()}.pdf`);
    toast(t("returnDone"));
  }

  // ---------- Copia de seguridad ----------
  document.getElementById("btn-export").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify({ app: "etiquetas-transporte", version: 1, exportedAt: new Date().toISOString(), ...db }, (k, v) => (k.startsWith("_") ? undefined : v), 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `copia_envios_${today()}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  document.getElementById("file-import").addEventListener("change", async (e) => {
    const f = e.target.files[0]; e.target.value = "";
    if (!f || !ready || !canEdit()) return;
    try {
      const data = JSON.parse(await f.text());
      if (!Array.isArray(data.shipments)) throw new Error("formato");
      mergeShipments(data.shipments);
    } catch (err) {
      alert(t("importError"));
    }
  });
  // Junta envíos (de una copia .json o de este navegador) con los que ya hay. Devuelve false si se cancela.
  function mergeShipments(list) {
    {
      const data = { shipments: list.map(cleanShipment) };
      const ids = new Set(db.shipments.map((s) => s.id));
      const nuevos = data.shipments.filter((s) => !ids.has(s.id));
      const repes = data.shipments.length - nuevos.length;
      let msg = t("importSummary", data.shipments.length, nuevos.length, repes);
      if (repes) msg += "\n\n" + t("importUpdate");
      else msg += "\n\n" + t("importAsk");
      if (!confirm(msg)) return false;
      data.shipments.forEach((s) => {
        const i = db.shipments.findIndex((x) => x.id === s.id);
        if (i >= 0) db.shipments[i] = s; else db.shipments.push(s);
      });
      save(); route(); toast(t("imported"));
      return true;
    }
  }
  // Asegura que un envío importado tiene la forma esperada
  function cleanShipment(s) {
    const out = Object.assign(newShipment(), s, { packer: s.packer || "" });
    delete out._meta;
    if (!out.id) out.id = uid();
    out.boxes = (Array.isArray(s.boxes) ? s.boxes : []).map((b, bi) => ({
      id: b.id || uid(), number: bi + 1, label: b.label || "", weight: b.weight || "",
      items: (Array.isArray(b.items) ? b.items : []).map((it) => ({
        id: it.id || uid(), qty: it.qty ?? "", description: it.description || "", ref: it.ref || "",
        returned: it.returned === undefined || it.returned === "" ? null : it.returned, note: it.note || "",
      })),
    }));
    return out;
  }

  // ---------- Pasar los datos de este navegador a la base compartida ----------
  const MIGRATED_KEY = STORE_KEY + ".subidoNube";
  function localShipments() {
    if (!CLOUD || !canEdit() || localStorage.getItem(MIGRATED_KEY)) return [];
    return load().shipments;
  }
  function migrationCard() {
    const n = localShipments().length;
    if (!n) return "";
    return `
      <div class="card notice">
        <b>${t("migrateTitle", n)}</b>
        <p class="muted" style="margin:6px 0 10px">${t("migrateHelp")}</p>
        <div class="row">
          <button class="primary" id="mig-go">${t("migrateBtn")}</button>
          <button id="mig-hide">${t("migrateHide")}</button>
        </div>
      </div>`;
  }
  function bindMigration() {
    const go = document.getElementById("mig-go");
    if (!go) return;
    go.addEventListener("click", () => {
      if (mergeShipments(localShipments())) localStorage.setItem(MIGRATED_KEY, new Date().toISOString());
    });
    document.getElementById("mig-hide").addEventListener("click", () => {
      localStorage.setItem(MIGRATED_KEY, "oculto"); renderList();
    });
  }

  // ---------- Usuarios (solo admin) ----------
  const ROLES = ["admin", "almacen", "jefe", "pendiente"];
  async function renderUsers() {
    app.innerHTML = `<div class="card"><p class="muted">${t("loading")}</p></div>`;
    let list;
    try { list = await window.Cloud.loadProfiles(); } catch (e) { console.error(e); app.innerHTML = `<div class="card"><p>${t("loadError")}</p></div>`; return; }
    list.forEach((p) => { profiles[p.id] = p; });
    if (location.hash !== "#usuarios") return;
    app.innerHTML = `
      <div class="toolbar row spread"><button data-nav="">${t("back")}</button></div>
      <div class="card">
        <h2>${t("usersTitle")}</h2>
        <p class="muted" style="margin-top:-6px">${t("usersHelp")}</p>
        <table>
          <thead><tr><th>${t("userName")}</th><th>${t("userEmail")}</th><th>${t("userRole")}</th><th>${t("userSince")}</th></tr></thead>
          <tbody>
            ${list.map((p) => `
              <tr data-user="${p.id}" class="${p.role === "pendiente" ? "pending" : ""}">
                <td><input type="text" data-uname value="${esc(p.full_name || "")}"></td>
                <td>${esc(p.email)}</td>
                <td><select data-urole ${p.id === window.Cloud.me.id ? "disabled" : ""}>
                  ${ROLES.map((r) => `<option value="${r}" ${p.role === r ? "selected" : ""}>${t("role_" + r)}</option>`).join("")}
                </select></td>
                <td>${esc(fmtDate(String(p.created_at).slice(0, 10)))}</td>
              </tr>`).join("")}
          </tbody>
        </table>
        <p class="muted" style="font-size:13px">${t("rolesExplain")}</p>
      </div>`;
    app.querySelector("[data-nav]").addEventListener("click", () => { location.hash = ""; });
    app.querySelectorAll("tr[data-user]").forEach((tr) => {
      const id = tr.dataset.user;
      const upd = async (patch) => {
        const { error } = await window.Cloud.sb.from("profiles").update(patch).eq("id", id);
        if (error) { console.error(error); toast(t("saveError")); return; }
        Object.assign(profiles[id], patch); toast(t("saved"));
        if (patch.role) tr.classList.toggle("pending", patch.role === "pendiente");
      };
      tr.querySelector("[data-urole]").addEventListener("change", (e) => upd({ role: e.target.value }));
      tr.querySelector("[data-uname]").addEventListener("change", (e) => upd({ full_name: e.target.value.trim() }));
    });
  }

  // ---------- Barra de usuario ----------
  function renderUserBox() {
    const box = document.getElementById("user-box");
    if (!CLOUD) { box.hidden = true; return; }
    const me = window.Cloud.me;
    document.body.classList.toggle("logged-out", !ready);
    document.body.classList.toggle("readonly", !canEdit());
    document.querySelector(".foot").innerHTML = t("footerCloud");
    if (!me) { box.hidden = true; return; }
    box.hidden = false;
    const st = window.Cloud.state;
    box.innerHTML = `
      <span class="sync ${st}" title="${t("sync_" + st)}">${st === "saved" ? "✓" : st === "saving" ? "…" : "⚠"} ${t("sync_" + st)}</span>
      <span class="who-am-i">${esc(myName())} · ${t("role_" + window.Cloud.role)}</span>
      ${isAdmin() ? `<button id="btn-users">${t("usersBtn")}</button>` : ""}
      <button id="btn-logout">${t("logout")}</button>`;
    const bu = document.getElementById("btn-users");
    if (bu) bu.addEventListener("click", () => { location.hash = "usuarios"; });
    document.getElementById("btn-logout").addEventListener("click", async () => {
      await window.Cloud.flush();
      await window.Cloud.sb.auth.signOut();
    });
  }

  // ---------- Inicio de sesión ----------
  function renderLogin(mode, msg) {
    mode = mode || "login";
    ready = false; renderUserBox();
    const title = { login: t("loginTitle"), signup: t("signupTitle"), reset: t("resetTitle"), newpass: t("newPassTitle") }[mode];
    app.innerHTML = `
      <div class="card login">
        <h2>${title}</h2>
        <p class="muted">${mode === "login" ? t("loginHelp") : mode === "signup" ? t("signupHelp") : mode === "reset" ? t("resetHelp") : ""}</p>
        ${msg ? `<p class="msg">${esc(msg)}</p>` : ""}
        <form id="auth-form">
          ${mode === "signup" ? `<div class="field"><label>${t("userName")}</label><input name="name" required autocomplete="name"></div>` : ""}
          ${mode !== "newpass" ? `<div class="field"><label>${t("userEmail")}</label><input name="email" type="email" required autocomplete="email"></div>` : ""}
          ${mode !== "reset" ? `<div class="field"><label>${t("password")}</label><input name="password" type="password" required minlength="6" autocomplete="${mode === "login" ? "current-password" : "new-password"}"></div>` : ""}
          <div class="row" style="margin-top:12px">
            <button class="primary" type="submit">${{ login: t("loginBtn"), signup: t("signupBtn"), reset: t("resetBtn"), newpass: t("newPassBtn") }[mode]}</button>
          </div>
        </form>
        <div class="row" style="margin-top:14px;font-size:14px">
          ${mode !== "login" && mode !== "newpass" ? `<button class="link" data-mode="login">${t("haveAccount")}</button>` : ""}
          ${mode === "login" ? `<button class="link" data-mode="signup">${t("noAccount")}</button>
          <button class="link" data-mode="reset">${t("forgot")}</button>` : ""}
        </div>
      </div>`;
    app.querySelectorAll("[data-mode]").forEach((b) => b.addEventListener("click", () => renderLogin(b.dataset.mode)));
    document.getElementById("auth-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const btn = e.target.querySelector("button[type=submit]"); btn.disabled = true;
      const auth = window.Cloud.sb.auth;
      const here = location.origin + location.pathname;
      let res;
      try {
        if (mode === "login") res = await auth.signInWithPassword({ email: f.get("email"), password: f.get("password") });
        else if (mode === "signup") {
          res = await auth.signUp({ email: f.get("email"), password: f.get("password"),
            options: { data: { full_name: String(f.get("name") || "").trim() }, emailRedirectTo: here } });
          if (!res.error && !res.data.session) { renderLogin("login", t("checkEmail")); return; }
        } else if (mode === "reset") {
          res = await auth.resetPasswordForEmail(f.get("email"), { redirectTo: here });
          if (!res.error) { renderLogin("login", t("resetSent")); return; }
        } else if (mode === "newpass") {
          res = await auth.updateUser({ password: f.get("password") });
          if (!res.error) { toast(t("passChanged")); recovering = false; startSession(res.data.user, true); return; }
        }
      } catch (err) { res = { error: err }; }
      btn.disabled = false;
      if (res && res.error) {
        console.error(res.error);
        const m = /invalid login/i.test(res.error.message) ? t("badLogin") : res.error.message;
        const p = app.querySelector(".msg") || Object.assign(document.createElement("p"), { className: "msg" });
        p.textContent = m; e.target.before(p);
      }
    });
  }

  function renderPending() {
    app.innerHTML = `
      <div class="card login">
        <h2>${t("pendingTitle")}</h2>
        <p>${t("pendingHelp", esc(window.Cloud.me.email || ""))}</p>
        <div class="row"><button class="primary" id="pend-retry">${t("retry")}</button></div>
      </div>`;
    document.getElementById("pend-retry").addEventListener("click", () => startSession(currentUser, true));
  }

  // ---------- Arranque en modo nube ----------
  let recovering = false;
  let currentUser = null, sessionStarted = null, channel = null, reloadTimer = null, remoteWaiting = false;

  async function startSession(user, force) {
    if (!user || recovering) return;
    if (!force && sessionStarted === user.id) return;
    sessionStarted = user.id; currentUser = user;
    app.innerHTML = `<div class="card"><p class="muted">${t("loading")}</p></div>`;
    try {
      let { data: me, error } = await window.Cloud.sb.from("profiles").select("*").eq("id", user.id).maybeSingle();
      if (error) throw error;
      if (!me) me = { id: user.id, email: user.email, full_name: "", role: "pendiente" };
      window.Cloud.me = me; window.Cloud.role = me.role; profiles[me.id] = me;
      if (me.role === "pendiente") { ready = false; renderUserBox(); renderPending(); return; }
      const [data, list, company] = await Promise.all([
        window.Cloud.loadAll(), window.Cloud.loadProfiles(), window.Cloud.loadSetting("company").catch(() => null),
      ]);
      db = data;
      list.forEach((p) => { profiles[p.id] = p; });
      companyCloud = company;
      ready = true;
      renderUserBox();
      route();
      if (!channel) channel = window.Cloud.subscribe(onRemoteChange);
    } catch (e) {
      console.error(e);
      sessionStarted = null;
      const noSchema = /PGRST205|42P01|schema cache|does not exist/i.test(String((e && (e.code + " " + e.message)) || e));
      app.innerHTML = `<div class="card"><p>${noSchema ? t("noSchema") : t("loadError")}</p><p class="muted">${esc(e.message || e)}</p>
        <button class="primary" id="load-retry">${t("retry")}</button></div>`;
      document.getElementById("load-retry").addEventListener("click", () => startSession(user, true));
    }
  }

  // Cambios hechos por otros usuarios: recargar (sin pisar lo que se está escribiendo)
  function onRemoteChange(payload) {
    if (payload.table === "profiles" && payload.new && window.Cloud.me && payload.new.id === window.Cloud.me.id
        && payload.new.role !== window.Cloud.role) { startSession(currentUser, true); return; }
    clearTimeout(reloadTimer); reloadTimer = setTimeout(applyRemote, 800);
  }
  function editingNow() {
    const a = document.activeElement;
    return a && app.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName);
  }
  async function applyRemote() {
    if (!ready) return;
    if (window.Cloud.hasPending() || editingNow()) { remoteWaiting = true; return; }
    remoteWaiting = false;
    try {
      const [data, list, company] = await Promise.all([
        window.Cloud.loadAll(), window.Cloud.loadProfiles(), window.Cloud.loadSetting("company").catch(() => companyCloud),
      ]);
      if (window.Cloud.hasPending() || editingNow()) { remoteWaiting = true; return; }
      db = data; list.forEach((p) => { profiles[p.id] = p; }); companyCloud = company;
      const y = window.scrollY; route(); window.scrollTo(0, y);
    } catch (e) { console.error(e); }
  }
  document.addEventListener("focusout", () => setTimeout(() => { if (remoteWaiting) applyRemote(); }, 300));

  applyStatic();
  if (!CLOUD) {
    document.getElementById("user-box").hidden = true;
    route();
  } else {
    app.innerHTML = `<div class="card"><p class="muted">${t("loading")}</p></div>`;
    document.body.classList.add("logged-out");
    window.Cloud.onState((st) => {
      renderUserBox();
      if (st === "saved" && remoteWaiting) applyRemote();
    });
    window.addEventListener("beforeunload", (e) => {
      if (window.Cloud.hasPending()) { window.Cloud.flush(); e.preventDefault(); e.returnValue = ""; }
    });
    window.Cloud.sb.auth.onAuthStateChange((event, session) => {
      // Las llamadas a Supabase dentro de este aviso pueden bloquearse: se hacen después
      setTimeout(() => {
        if (event === "PASSWORD_RECOVERY") { recovering = true; renderLogin("newpass"); return; }
        if (session && session.user) startSession(session.user);
        else {
          sessionStarted = null; currentUser = null; window.Cloud.me = null; window.Cloud.role = "pendiente";
          db = { shipments: [] }; profiles = {};
          if (channel) { window.Cloud.sb.removeChannel(channel); channel = null; }
          if (!document.getElementById("auth-form")) renderLogin(); // un login fallido no borra el aviso
        }
      }, 0);
    });
  }
})();
