/* Etiquetas de Transporte · Almacén
 * App 100% en el navegador: los datos se guardan en localStorage.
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
    lang = e.target.value; localStorage.setItem("etiquetas-transporte.lang", lang); applyStatic(); route();
  });

  // ---------- Datos ----------
  let db = load();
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
  function save() { localStorage.setItem(STORE_KEY, JSON.stringify(db)); }
  function uid() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); }
  function today() { return new Date().toISOString().slice(0, 10); }
  function find(id) { return db.shipments.find((s) => s.id === id); }

  function newItem() { return { id: uid(), qty: 1, description: "", ref: "", returned: null, note: "" }; }
  function newBox(n) { return { id: uid(), number: n, label: "", weight: "", items: [newItem()] }; }
  function newShipment() {
    return {
      id: uid(), createdAt: new Date().toISOString(),
      projectName: "", projectNumber: "", destination: "", address: "",
      projectManager: "", packer: "", date: today(), returnDate: "", notes: "",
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
    const h = location.hash.replace(/^#/, "");
    const [view, id] = h.split("/");
    if ((view === "envio" || view === "retorno") && find(id)) {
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
    const s = newShipment(); db.shipments.unshift(s); save(); location.hash = "envio/" + s.id;
  });

  // ---------- Lista ----------
  function renderList() {
    const q = listFilter.toLowerCase();
    const rows = db.shipments.filter((s) =>
      !q || [s.projectName, s.projectNumber, s.destination, s.projectManager, s.packer].join(" ").toLowerCase().includes(q));
    app.innerHTML = `
      <div class="card">
        <div class="row spread">
          <h2>${t("shipments")}</h2>
          <input class="search" id="search" placeholder="${t("searchPh")}" value="${esc(listFilter)}">
        </div>
        ${db.shipments.length === 0 ? `
          <div class="empty">
            <p>${t("noShipments")}</p>
            <button class="primary" id="empty-new">${t("createFirst")}</button>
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
                <td class="act" style="white-space:nowrap">
                  <button class="small" data-dup="${s.id}" title="${t("duplicate")}">⧉</button>
                  <button class="small danger" data-del="${s.id}" title="${t("delete")}">✕</button>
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
      s.boxes.forEach((bx) => { bx.id = uid(); bx.items.forEach((it) => { it.id = uid(); it.returned = null; it.note = ""; }); });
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
      <p class="muted" id="print-help" style="margin:0 0 10px;font-size:13px">${t("printHelp")}</p>

      <div class="card">
        <h2>${t("shipmentData")}</h2>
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
  }

  function bindEditor(s) {
    app.querySelector("[data-nav]").addEventListener("click", () => { location.hash = ""; });
    const sizeSel = document.getElementById("label-size");
    sizeSel.value = localStorage.getItem(STORE_KEY + ".labelSize") || "100x100";
    if (!sizeSel.value) sizeSel.value = "100x100";
    const syncHelp = () => { document.getElementById("print-help").style.display = THERMAL[sizeSel.value] ? "" : "none"; };
    syncHelp(); sizeSel.addEventListener("change", syncHelp);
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
    document.getElementById("btn-manifest").addEventListener("click", () => { if (validate(s)) pdfManifest(s); });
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
                  <td>${esc(it.description)}</td>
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
        it.returned = e.target.checked ? qty(it) : null; touchReturnDate(s); save(); renderReturnKeepScroll();
      });
      tr.querySelector("[data-ret]").addEventListener("change", (e) => {
        it.returned = e.target.value === "" ? null : e.target.value; touchReturnDate(s); save(); renderReturnKeepScroll();
      });
      tr.querySelector("[data-note]").addEventListener("input", (e) => { it.note = e.target.value; save(); });
    });
    document.getElementById("all-ok").addEventListener("click", () => {
      all.forEach(({ it }) => { it.returned = qty(it); }); touchReturnDate(s); save(); renderReturnKeepScroll();
    });
    document.getElementById("all-reset").addEventListener("click", () => {
      if (!confirm(t("confirmReset"))) return;
      all.forEach(({ it }) => { it.returned = null; }); save(); renderReturnKeepScroll();
    });
    document.getElementById("btn-report").addEventListener("click", () => pdfReturn(s));
  }
  function touchReturnDate(s) { if (!s.returnDate) s.returnDate = today(); }
  function renderReturnKeepScroll() { const y = window.scrollY; renderReturn(); window.scrollTo(0, y); }

  // ---------- PDF ----------
  const LABEL_SIZES = { "100x100": [100, 100], a4: [210, 297], a5: [148, 210], a6: [105, 148], "100x150": [100, 150] };
  const THERMAL = { "100x100": true, "100x150": true };

  function pdfLabels(s, sizeKey, mode) {
    const [W, H] = LABEL_SIZES[sizeKey] || LABEL_SIZES["100x100"];
    const compact = H / W < 1.2;
    // Impresoras térmicas (Zebra/ZDesigner) imprimen solo en negro: usar negro puro.
    const ink = THERMAL[sizeKey] ? [0, 0, 0] : [16, 35, 63];
    const doc = new jsPDF({ unit: "mm", format: [W, H], orientation: "portrait" });
    const k = W / 105; // escala respecto a A6
    const M = 5 * Math.min(k, 1.6);
    const total = s.boxes.length;

    s.boxes.forEach((b, bi) => {
      if (bi > 0) doc.addPage([W, H], "portrait");
      let y = M;
      doc.setLineWidth(0.6); doc.rect(M / 2, M / 2, W - M, H - M);

      if (compact) {
        // Diseño compacto para etiqueta cuadrada (100×100 mm)
        const bandH = 11;
        doc.setFillColor(...ink); doc.rect(M / 2, M / 2, W - M, bandH, "F");
        doc.setTextColor(255); doc.setFont("helvetica", "bold"); doc.setFontSize(17);
        doc.text(`${t("BOX")} ${bi + 1} / ${total}`, M, M / 2 + 8);
        doc.setFontSize(12);
        doc.text(doc.splitTextToSize(s.projectNumber || "", (W - 2 * M) / 2)[0] || "", W - M, M / 2 + 7.6, { align: "right" });
        doc.setTextColor(0);
        y = M / 2 + bandH + 5;
        doc.setFont("helvetica", "bold"); doc.setFontSize(11);
        doc.text(doc.splitTextToSize(s.projectName || "", W - 2 * M)[0] || "", M, y); y += 5.5;
        doc.setFont("helvetica", "normal"); doc.setFontSize(6.5); doc.text(t("L_DESTINATION"), M, y); y += 4.2;
        doc.setFont("helvetica", "bold"); doc.setFontSize(12);
        const dl = doc.splitTextToSize(s.destination || "", W - 2 * M).slice(0, 2);
        doc.text(dl, M, y); y += dl.length * 4.8;
        if (s.address) {
          doc.setFont("helvetica", "normal"); doc.setFontSize(7.5);
          doc.text(doc.splitTextToSize(s.address, W - 2 * M)[0], M, y); y += 3.6;
        }
        doc.setLineWidth(0.3); doc.line(M, y - 0.5, W - M, y - 0.5); y += 3;
        const col3 = (W - 2 * M) / 3;
        [[t("L_PM_SHORT"), s.projectManager], [t("L_PACKER"), s.packer],
         [t("L_DATE") + (b.weight ? " · " + t("L_WEIGHT") : ""), fmtDate(s.date) + (b.weight ? " · " + b.weight + " kg" : "")]].forEach(([l, v], i) => {
          const x = M + i * col3;
          doc.setFont("helvetica", "normal"); doc.setFontSize(5.8); doc.text(l, x, y);
          doc.setFont("helvetica", "bold"); doc.setFontSize(7.5);
          doc.text(doc.splitTextToSize(String(v || "—"), col3 - 1.5)[0], x, y + 3.4);
        });
        y += 6.5;
        if (b.label) {
          doc.setFont("helvetica", "italic"); doc.setFontSize(7);
          doc.text(doc.splitTextToSize(b.label, W - 2 * M)[0], M, y); y += 3.2;
        }
        y += 0.5;
      } else {
        // Cabecera: nº de caja
        doc.setFillColor(...ink); doc.rect(M / 2, M / 2, W - M, 16 * k, "F");
        doc.setTextColor(255); doc.setFont("helvetica", "bold"); doc.setFontSize(20 * k);
        doc.text(`${t("BOX")} ${bi + 1} / ${total}`, W / 2, M / 2 + 11 * k, { align: "center" });
        doc.setTextColor(0);
        y = M / 2 + 16 * k + 6 * k;

        // Proyecto
        doc.setFont("helvetica", "normal"); doc.setFontSize(7.5 * k); doc.setTextColor(90);
        doc.text(t("L_PROJECT"), M, y); doc.setTextColor(0);
        y += 5 * k;
        doc.setFont("helvetica", "bold"); doc.setFontSize(15 * k);
        const pl = doc.splitTextToSize(`${s.projectNumber || ""}${s.projectNumber && s.projectName ? " · " : ""}${s.projectName || ""}`, W - 2 * M);
        doc.text(pl.slice(0, 2), M, y); y += pl.slice(0, 2).length * 6 * k + 1 * k;

        // Destino
        doc.setFont("helvetica", "normal"); doc.setFontSize(7.5 * k); doc.setTextColor(90);
        doc.text(t("L_DESTINATION"), M, y); doc.setTextColor(0); y += 5 * k;
        doc.setFont("helvetica", "bold"); doc.setFontSize(13 * k);
        const dl = doc.splitTextToSize(s.destination || "", W - 2 * M);
        doc.text(dl.slice(0, 2), M, y); y += dl.slice(0, 2).length * 5.2 * k;
        if (s.address) {
          doc.setFont("helvetica", "normal"); doc.setFontSize(8 * k);
          const al = doc.splitTextToSize(s.address, W - 2 * M).slice(0, 2);
          doc.text(al, M, y); y += al.length * 3.6 * k;
        }
        y += 2 * k;

        // Datos en dos columnas
        const col = (W - 2 * M) / 2;
        const kv = (label, val, x, yy) => {
          doc.setFont("helvetica", "normal"); doc.setFontSize(6.5 * k); doc.setTextColor(90);
          doc.text(label, x, yy); doc.setTextColor(0);
          doc.setFont("helvetica", "bold"); doc.setFontSize(8.5 * k);
          doc.text(doc.splitTextToSize(String(val || "—"), col - 2)[0], x, yy + 4 * k);
        };
        doc.setLineWidth(0.2); doc.line(M, y - 1 * k, W - M, y - 1 * k); y += 3 * k;
        kv(t("L_PM"), s.projectManager, M, y);
        kv(t("L_SHIPDATE"), fmtDate(s.date), M + col, y); y += 10 * k;
        kv(t("L_PACKER"), s.packer, M, y);
        kv(t("L_WEIGHT"), b.weight ? b.weight + " kg" : "", M + col, y); y += 9 * k;
        if (b.label) {
          doc.setFont("helvetica", "italic"); doc.setFontSize(8 * k);
          doc.text(doc.splitTextToSize(b.label, W - 2 * M)[0], M, y); y += 4 * k;
        }
      }

      // Contenido
      const items = b.items.filter(isFilled);
      doc.autoTable({
        startY: y,
        margin: { left: M, right: M, top: M + 12 * k, bottom: M + 3 },
        head: [[t("colQtyShort"), t("colContents"), t("colRefShort")]],
        body: items.length ? items.map((it) => [String(qty(it)), it.description, it.ref]) : [["", t("emptyBox"), ""]],
        theme: "grid",
        styles: { fontSize: Math.max(6, 7.5 * Math.min(k, 1.5)), cellPadding: 0.8 * k, overflow: "linebreak" },
        headStyles: { fillColor: ink, textColor: 255 },
        bodyStyles: THERMAL[sizeKey] ? { textColor: 0, lineColor: 0 } : {},
        columnStyles: { 0: { cellWidth: 11 * k, halign: "center" }, 2: { cellWidth: (W - 2 * M) * 0.28 } },
        didDrawPage: (data) => {
          if (data.pageNumber > 1) {
            doc.setLineWidth(0.6); doc.rect(M / 2, M / 2, W - M, H - M);
            doc.setFillColor(...ink); doc.rect(M / 2, M / 2, W - M, 9 * k, "F");
            doc.setTextColor(255); doc.setFont("helvetica", "bold"); doc.setFontSize(11 * k);
            doc.text(`${t("BOX")} ${bi + 1} / ${total} ${t("continued")} · ${s.projectNumber || ""}`, W / 2, M / 2 + 6.3 * k, { align: "center" });
            doc.setTextColor(0);
          }
          doc.setFont("helvetica", "normal"); doc.setFontSize(6 * k); doc.setTextColor(120);
          doc.text(`${s.projectNumber || ""} · ${t("Box")} ${bi + 1}/${total}`, W - M, H - M / 2 - 1, { align: "right" });
          doc.setTextColor(0);
        },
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
    doc.setFillColor(16, 35, 63); doc.rect(0, 0, W, 22, "F");
    doc.setTextColor(255); doc.setFont("helvetica", "bold"); doc.setFontSize(16);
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

  function pdfManifest(s) {
    const doc = new jsPDF({ unit: "mm", format: "a4" });
    let y = pdfHeader(doc, s, t("manifestTitle"));
    const all = itemsOf(s);
    doc.setFontSize(10); doc.setFont("helvetica", "bold");
    doc.text(t("totalLine", s.boxes.length, s.boxes.length === 1 ? t("box1") : t("boxN"), all.length, all.reduce((a, { it }) => a + qty(it), 0)), 14, y);
    y += 4;

    const body = [];
    s.boxes.forEach((b, bi) => {
      body.push([{ content: `${t("BOX")} ${bi + 1} / ${s.boxes.length}${b.label ? " · " + b.label : ""}${b.weight ? " · " + b.weight + " kg" : ""}`, colSpan: 5,
        styles: { fillColor: [230, 236, 245], fontStyle: "bold" } }]);
      const items = b.items.filter(isFilled);
      if (!items.length) body.push(["", "", t("emptyBox"), "", ""]);
      items.forEach((it, ii) => body.push([`${bi + 1}.${ii + 1}`, String(qty(it)), it.description, it.ref, ""]));
    });
    doc.autoTable({
      startY: y,
      head: [["#", t("colQtyShort"), t("colDesc"), t("colRefSerial"), t("colReturned")]],
      body,
      theme: "grid",
      styles: { fontSize: 9, cellPadding: 1.6 },
      headStyles: { fillColor: [16, 35, 63] },
      columnStyles: { 0: { cellWidth: 12 }, 1: { cellWidth: 14, halign: "center" }, 3: { cellWidth: 45 }, 4: { cellWidth: 20 } },
      margin: { left: 14, right: 14, bottom: 16 },
    });
    signatures(doc, doc.lastAutoTable.finalY + 12, [t("sigPacked"), t("sigCarrier"), t("sigReceived")]);
    pdfFooter(doc, s);
    doc.save(`${t("file_manifest")}_${fileSafe(s.projectNumber || s.projectName)}_${s.date || today()}.pdf`);
    toast(t("manifestDone"));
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
        theme: "grid",
        styles: { fontSize: 9, cellPadding: 1.5 },
        headStyles: { fillColor: [198, 40, 40] },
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
      body.push([{ content: `${t("BOX")} ${bi + 1} / ${s.boxes.length}${b.label ? " · " + b.label : ""}`, colSpan: 6, styles: { fillColor: [230, 236, 245], fontStyle: "bold" } }]);
      items.forEach((it) => {
        const m = missingQty(it);
        body.push([it.description, it.ref, String(qty(it)), String(returnedQty(it)),
          { content: m ? String(m) : t("ok"), styles: { textColor: m ? [198, 40, 40] : [26, 127, 55], fontStyle: "bold" } }, it.note || ""]);
      });
    });
    doc.autoTable({
      startY: y,
      head: [[t("colMaterial"), t("colRef"), t("colSent"), t("colReturned"), t("colMissing"), t("colNote")]],
      body, theme: "grid",
      styles: { fontSize: 9, cellPadding: 1.5 },
      headStyles: { fillColor: [16, 35, 63] },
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
    const blob = new Blob([JSON.stringify({ app: "etiquetas-transporte", version: 1, exportedAt: new Date().toISOString(), ...db }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `copia_envios_${today()}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  document.getElementById("file-import").addEventListener("change", async (e) => {
    const f = e.target.files[0]; e.target.value = "";
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!Array.isArray(data.shipments)) throw new Error("formato");
      const ids = new Set(db.shipments.map((s) => s.id));
      const nuevos = data.shipments.filter((s) => !ids.has(s.id));
      const repes = data.shipments.length - nuevos.length;
      let msg = t("importSummary", data.shipments.length, nuevos.length, repes);
      if (repes) msg += "\n\n" + t("importUpdate");
      else msg += "\n\n" + t("importAsk");
      if (!confirm(msg)) return;
      data.shipments.forEach((s) => {
        const i = db.shipments.findIndex((x) => x.id === s.id);
        if (i >= 0) db.shipments[i] = s; else db.shipments.push(s);
      });
      save(); route(); toast(t("imported"));
    } catch (err) {
      alert(t("importError"));
    }
  });

  applyStatic();
  route();
})();
