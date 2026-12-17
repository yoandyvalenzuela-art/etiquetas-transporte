/* Etiquetas de Transporte · Almacén
 * App 100% en el navegador: los datos se guardan en localStorage.
 */
(function () {
  "use strict";

  const STORE_KEY = "etiquetas-transporte.v1";
  const app = document.getElementById("app");
  const { jsPDF } = window.jspdf;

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
    if (!anyReturn) return { key: "sent", text: "Enviado" };
    const missing = all.reduce((a, { it }) => a + missingQty(it), 0);
    return missing === 0 ? { key: "done", text: "Devuelto completo" } : { key: "partial", text: "Faltan " + missing + " uds." };
  }

  // ---------- Utilidades UI ----------
  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function fmtDate(d) {
    if (!d) return "";
    const [y, m, day] = d.split("-");
    return day && m && y ? `${day}/${m}/${y}` : d;
  }
  let toastTimer;
  function toast(msg) {
    let t = document.querySelector(".toast");
    if (!t) { t = document.createElement("div"); t.className = "toast"; document.body.appendChild(t); }
    t.textContent = msg; t.classList.add("show");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
  }
  function fileSafe(s) { return String(s || "").replace(/[^\w\-]+/g, "_").replace(/_+/g, "_").slice(0, 40); }
  function shipmentTitle(s) { return [s.projectNumber, s.projectName].filter(Boolean).join(" · ") || "Envío sin nombre"; }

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
          <h2>Envíos</h2>
          <input class="search" id="search" placeholder="Buscar proyecto, número, destino…" value="${esc(listFilter)}">
        </div>
        ${db.shipments.length === 0 ? `
          <div class="empty">
            <p>Todavía no hay envíos.</p>
            <button class="primary" id="empty-new">+ Crear el primer envío</button>
          </div>` : `
        <table>
          <thead><tr>
            <th>Nº proyecto</th><th>Proyecto</th><th>Destino</th><th>Fecha</th><th>Cajas</th><th>Estado</th><th class="act"></th>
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
                  <button class="small" data-dup="${s.id}" title="Duplicar">⧉</button>
                  <button class="small danger" data-del="${s.id}" title="Eliminar">✕</button>
                </td>
              </tr>`; }).join("")}
          </tbody>
        </table>
        ${rows.length === 0 ? `<p class="muted">No hay resultados para “${esc(listFilter)}”.</p>` : ""}`}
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
      if (confirm(`¿Eliminar el envío "${shipmentTitle(s)}"? Esta acción no se puede deshacer.`)) {
        db.shipments = db.shipments.filter((x) => x !== s); save(); renderList();
      }
    }));
    app.querySelectorAll("[data-dup]").forEach((b) => b.addEventListener("click", (e) => {
      e.stopPropagation();
      const s = JSON.parse(JSON.stringify(find(b.dataset.dup)));
      s.id = uid(); s.createdAt = new Date().toISOString(); s.date = today(); s.returnDate = "";
      s.boxes.forEach((bx) => { bx.id = uid(); bx.items.forEach((it) => { it.id = uid(); it.returned = null; it.note = ""; }); });
      db.shipments.unshift(s); save(); location.hash = "envio/" + s.id; toast("Envío duplicado");
    }));
  }

  // ---------- Editor ----------
  const FIELDS = [
    ["projectName", "Nombre del proyecto", true],
    ["projectNumber", "Número de proyecto", true],
    ["destination", "Destino (lugar de envío)", true],
    ["address", "Dirección / contacto en destino", false],
    ["projectManager", "Jefe de proyecto", true],
    ["packer", "Empacado por", true],
    ["date", "Fecha de envío", true, "date"],
  ];

  function renderEditor() {
    const s = find(current);
    app.innerHTML = `
      <div class="toolbar row spread">
        <button data-nav="">← Envíos</button>
        <div class="row">
          <select id="label-size" title="Tamaño de etiqueta">
            <option value="a4">Etiqueta A4 (1 por hoja)</option>
            <option value="a5">Etiqueta A5</option>
            <option value="a6">Etiqueta A6 (105×148 mm)</option>
            <option value="100x150">Etiqueta térmica 100×150 mm</option>
          </select>
          <button class="primary" id="btn-labels">🏷️ Etiquetas PDF</button>
          <button class="primary" id="btn-manifest">📄 Albarán / Manifiesto PDF</button>
          <button id="btn-return">↩︎ Control de retorno</button>
        </div>
      </div>

      <div class="card">
        <h2>Datos del envío</h2>
        <div class="grid">
          ${FIELDS.map(([k, label, req, type]) => `
            <div class="field">
              <label class="${req ? "req" : ""}" for="f-${k}">${label}</label>
              <input id="f-${k}" data-field="${k}" type="${type || "text"}" value="${esc(s[k])}">
            </div>`).join("")}
          <div class="field wide">
            <label for="f-notes">Observaciones</label>
            <textarea id="f-notes" data-field="notes" rows="2">${esc(s.notes)}</textarea>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="row spread">
          <h2>Cajas y material (${s.boxes.length} ${s.boxes.length === 1 ? "caja" : "cajas"})</h2>
          <button id="add-box">+ Añadir caja</button>
        </div>
        ${s.boxes.map((b, bi) => `
          <div class="box" data-box="${b.id}">
            <div class="box-head">
              <span class="tag">CAJA ${bi + 1} / ${s.boxes.length}</span>
              <input data-boxfield="label" placeholder="Descripción de la caja (opcional)" value="${esc(b.label)}" style="flex:1;min-width:180px">
              <input data-boxfield="weight" placeholder="Peso (kg)" value="${esc(b.weight)}" style="width:110px">
              <button class="small" data-boxup="${b.id}" title="Subir" ${bi === 0 ? "disabled" : ""}>↑</button>
              <button class="small" data-boxdown="${b.id}" title="Bajar" ${bi === s.boxes.length - 1 ? "disabled" : ""}>↓</button>
              <button class="small danger" data-delbox="${b.id}">Eliminar caja</button>
            </div>
            <table>
              <thead><tr><th class="num">Cantidad</th><th>Descripción del material</th><th style="width:28%">Referencia / Nº serie</th><th class="act"></th></tr></thead>
              <tbody>
                ${b.items.map((it) => `
                  <tr data-item="${it.id}">
                    <td class="num"><input type="number" min="0" step="any" data-itemfield="qty" value="${esc(it.qty)}"></td>
                    <td><input type="text" data-itemfield="description" value="${esc(it.description)}" placeholder="Ej.: Cable HDMI 5 m"></td>
                    <td><input type="text" data-itemfield="ref" value="${esc(it.ref)}"></td>
                    <td class="act"><button class="small danger" data-delitem="${it.id}" title="Quitar línea">✕</button></td>
                  </tr>`).join("")}
              </tbody>
            </table>
            <div class="row" style="margin-top:8px">
              <button class="small" data-additem="${b.id}">+ Añadir material</button>
              <span class="muted" style="font-size:13px">Consejo: pulsa Enter en la última línea para añadir otra.</span>
            </div>
          </div>`).join("")}
      </div>`;

    bindEditor(s);
  }

  function bindEditor(s) {
    app.querySelector("[data-nav]").addEventListener("click", () => { location.hash = ""; });
    const sizeSel = document.getElementById("label-size");
    sizeSel.value = localStorage.getItem(STORE_KEY + ".labelSize") || "a6";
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
      if (bx.items.some(isFilled) && !confirm("¿Eliminar esta caja y todo su contenido?")) return;
      s.boxes = s.boxes.filter((x) => x !== bx); save(); renderEditor();
    }));
    const move = (id, d) => {
      const i = s.boxes.findIndex((x) => x.id === id); const j = i + d;
      if (j < 0 || j >= s.boxes.length) return;
      [s.boxes[i], s.boxes[j]] = [s.boxes[j], s.boxes[i]]; save(); renderEditor();
    };
    app.querySelectorAll("[data-boxup]").forEach((b) => b.addEventListener("click", () => move(b.dataset.boxup, -1)));
    app.querySelectorAll("[data-boxdown]").forEach((b) => b.addEventListener("click", () => move(b.dataset.boxdown, 1)));

    document.getElementById("btn-labels").addEventListener("click", () => { if (validate(s)) pdfLabels(s, sizeSel.value); });
    document.getElementById("btn-manifest").addEventListener("click", () => { if (validate(s)) pdfManifest(s); });
    document.getElementById("btn-return").addEventListener("click", () => { location.hash = "retorno/" + s.id; });
  }

  function validate(s) {
    const missing = FIELDS.filter(([k, , req]) => req && !String(s[k] || "").trim()).map(([, l]) => l);
    if (s.boxes.length === 0) missing.push("al menos una caja");
    else if (!itemsOf(s).length) missing.push("al menos un material");
    if (missing.length) {
      return confirm("Faltan datos:\n• " + missing.join("\n• ") + "\n\n¿Generar el PDF de todas formas?");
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
        <button data-nav="envio/${s.id}">← Volver al envío</button>
        <div class="row">
          <button id="all-ok">✓ Marcar todo como devuelto</button>
          <button id="all-reset">Borrar conteo</button>
          <button class="primary" id="btn-report">📄 Informe de retorno PDF</button>
        </div>
      </div>

      <div class="card">
        <h2>Control de retorno · ${esc(shipmentTitle(s))}</h2>
        <p class="muted" style="margin-top:-6px">Destino: ${esc(s.destination)} · Enviado el ${esc(fmtDate(s.date))} · Jefe de proyecto: ${esc(s.projectManager)}</p>
        <div class="grid" style="margin-bottom:12px">
          <div class="field"><label for="f-returnDate">Fecha de retorno</label>
            <input id="f-returnDate" type="date" value="${esc(s.returnDate)}"></div>
          <div class="field"><label for="f-returnBy">Revisado por</label>
            <input id="f-returnBy" type="text" value="${esc(s.returnBy || "")}"></div>
        </div>
        <div class="stats">
          <div class="stat"><span class="muted">Unidades enviadas</span><b>${sent}</b></div>
          <div class="stat ok"><span class="muted">Unidades devueltas</span><b>${ret}</b></div>
          <div class="stat ${miss ? "bad" : "ok"}"><span class="muted">Unidades que faltan</span><b>${miss}</b></div>
          <div class="stat ${missLines ? "bad" : "ok"}"><span class="muted">Líneas con faltas</span><b>${missLines}</b></div>
        </div>
      </div>

      <div class="card">
        <p class="muted" style="margin-top:0">Marca la casilla si ha vuelto todo, o escribe la cantidad que ha vuelto. Lo que no se marque se cuenta como <b>faltante</b>.</p>
        ${s.boxes.map((b, bi) => {
          const items = b.items.filter(isFilled);
          if (!items.length) return "";
          return `
          <h3 style="margin:14px 0 6px">Caja ${bi + 1} / ${s.boxes.length}${b.label ? " · " + esc(b.label) : ""}</h3>
          <table>
            <thead><tr><th class="act">OK</th><th>Material</th><th>Referencia</th><th class="num">Enviado</th><th class="num">Devuelto</th><th class="num">Falta</th><th>Nota</th></tr></thead>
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
                  <td><input type="text" data-note value="${esc(it.note)}" placeholder="Ej.: roto, se queda en obra…"></td>
                </tr>`; }).join("")}
            </tbody>
          </table>`; }).join("")}
        ${all.length === 0 ? `<p class="empty">Este envío no tiene material.</p>` : ""}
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
      if (!confirm("¿Borrar todo el conteo de retorno de este envío?")) return;
      all.forEach(({ it }) => { it.returned = null; }); save(); renderReturnKeepScroll();
    });
    document.getElementById("btn-report").addEventListener("click", () => pdfReturn(s));
  }
  function touchReturnDate(s) { if (!s.returnDate) s.returnDate = today(); }
  function renderReturnKeepScroll() { const y = window.scrollY; renderReturn(); window.scrollTo(0, y); }

  // ---------- PDF ----------
  const LABEL_SIZES = { a4: [210, 297], a5: [148, 210], a6: [105, 148], "100x150": [100, 150] };

  function pdfLabels(s, sizeKey) {
    const [W, H] = LABEL_SIZES[sizeKey] || LABEL_SIZES.a6;
    const doc = new jsPDF({ unit: "mm", format: [W, H], orientation: "portrait" });
    const k = W / 105; // escala respecto a A6
    const M = 5 * Math.min(k, 1.6);
    const total = s.boxes.length;

    s.boxes.forEach((b, bi) => {
      if (bi > 0) doc.addPage([W, H], "portrait");
      let y = M;
      doc.setLineWidth(0.6); doc.rect(M / 2, M / 2, W - M, H - M);

      // Cabecera: nº de caja
      doc.setFillColor(16, 35, 63); doc.rect(M / 2, M / 2, W - M, 16 * k, "F");
      doc.setTextColor(255); doc.setFont("helvetica", "bold"); doc.setFontSize(20 * k);
      doc.text(`CAJA ${bi + 1} / ${total}`, W / 2, M / 2 + 11 * k, { align: "center" });
      doc.setTextColor(0);
      y = M / 2 + 16 * k + 6 * k;

      // Proyecto
      doc.setFont("helvetica", "normal"); doc.setFontSize(7.5 * k); doc.setTextColor(90);
      doc.text("PROYECTO", M, y); doc.setTextColor(0);
      y += 5 * k;
      doc.setFont("helvetica", "bold"); doc.setFontSize(15 * k);
      const pl = doc.splitTextToSize(`${s.projectNumber || ""}${s.projectNumber && s.projectName ? " · " : ""}${s.projectName || ""}`, W - 2 * M);
      doc.text(pl.slice(0, 2), M, y); y += pl.slice(0, 2).length * 6 * k + 1 * k;

      // Destino
      doc.setFont("helvetica", "normal"); doc.setFontSize(7.5 * k); doc.setTextColor(90);
      doc.text("DESTINO", M, y); doc.setTextColor(0); y += 5 * k;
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
      kv("JEFE DE PROYECTO", s.projectManager, M, y);
      kv("FECHA DE ENVÍO", fmtDate(s.date), M + col, y); y += 10 * k;
      kv("EMPACADO POR", s.packer, M, y);
      kv("PESO", b.weight ? b.weight + " kg" : "", M + col, y); y += 9 * k;
      if (b.label) {
        doc.setFont("helvetica", "italic"); doc.setFontSize(8 * k);
        doc.text(doc.splitTextToSize(b.label, W - 2 * M)[0], M, y); y += 4 * k;
      }

      // Contenido
      const items = b.items.filter(isFilled);
      doc.autoTable({
        startY: y,
        margin: { left: M, right: M, top: M + 12 * k, bottom: M + 3 },
        head: [["Cant.", "Contenido", "Ref."]],
        body: items.length ? items.map((it) => [String(qty(it)), it.description, it.ref]) : [["", "(caja vacía)", ""]],
        theme: "grid",
        styles: { fontSize: Math.max(6, 7.5 * Math.min(k, 1.5)), cellPadding: 0.8 * k, overflow: "linebreak" },
        headStyles: { fillColor: [16, 35, 63] },
        columnStyles: { 0: { cellWidth: 11 * k, halign: "center" }, 2: { cellWidth: (W - 2 * M) * 0.28 } },
        didDrawPage: (data) => {
          if (data.pageNumber > 1) {
            doc.setLineWidth(0.6); doc.rect(M / 2, M / 2, W - M, H - M);
            doc.setFillColor(16, 35, 63); doc.rect(M / 2, M / 2, W - M, 9 * k, "F");
            doc.setTextColor(255); doc.setFont("helvetica", "bold"); doc.setFontSize(11 * k);
            doc.text(`CAJA ${bi + 1} / ${total} (continuación) · ${s.projectNumber || ""}`, W / 2, M / 2 + 6.3 * k, { align: "center" });
            doc.setTextColor(0);
          }
          doc.setFont("helvetica", "normal"); doc.setFontSize(6 * k); doc.setTextColor(120);
          doc.text(`${s.projectNumber || ""} · Caja ${bi + 1}/${total}`, W - M, H - M / 2 - 1, { align: "right" });
          doc.setTextColor(0);
        },
      });
    });

    doc.save(`Etiquetas_${fileSafe(s.projectNumber || s.projectName)}_${s.date || today()}.pdf`);
    toast("Etiquetas generadas");
  }

  function pdfHeader(doc, s, title) {
    const W = doc.internal.pageSize.getWidth();
    doc.setFillColor(16, 35, 63); doc.rect(0, 0, W, 22, "F");
    doc.setTextColor(255); doc.setFont("helvetica", "bold"); doc.setFontSize(16);
    doc.text(title, 14, 14);
    doc.setFontSize(10); doc.setFont("helvetica", "normal");
    doc.text(`Proyecto ${s.projectNumber || "—"}`, W - 14, 14, { align: "right" });
    doc.setTextColor(0);

    doc.autoTable({
      startY: 28,
      theme: "plain",
      styles: { fontSize: 10, cellPadding: 1.2 },
      columnStyles: { 0: { fontStyle: "bold", cellWidth: 42 }, 2: { fontStyle: "bold", cellWidth: 38 } },
      body: [
        ["Nombre del proyecto", s.projectName, "Nº de proyecto", s.projectNumber],
        ["Destino", s.destination, "Fecha de envío", fmtDate(s.date)],
        ["Jefe de proyecto", s.projectManager, "Empacado por", s.packer],
        ...(s.address ? [["Dirección / contacto", { content: s.address, colSpan: 3 }]] : []),
        ...(s.notes ? [["Observaciones", { content: s.notes, colSpan: 3 }]] : []),
      ],
    });
    return doc.lastAutoTable.finalY + 6;
  }

  function pdfFooter(doc, s) {
    const n = doc.getNumberOfPages();
    const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
    for (let i = 1; i <= n; i++) {
      doc.setPage(i); doc.setFontSize(8); doc.setTextColor(120);
      doc.text(`${shipmentTitle(s)} · generado el ${fmtDate(today())}`, 14, H - 8);
      doc.text(`Página ${i} de ${n}`, W - 14, H - 8, { align: "right" });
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
      doc.text("Nombre:", x, y + 8); doc.text("Firma:", x, y + 18); doc.text("Fecha:", x, y + 28);
      doc.setTextColor(0); doc.setLineWidth(0.2);
      [8, 18, 28].forEach((dy) => doc.line(x + 14, y + dy + 0.5, x + w, y + dy + 0.5));
    });
  }

  function pdfManifest(s) {
    const doc = new jsPDF({ unit: "mm", format: "a4" });
    let y = pdfHeader(doc, s, "ALBARÁN DE ENVÍO / MANIFIESTO");
    const all = itemsOf(s);
    doc.setFontSize(10); doc.setFont("helvetica", "bold");
    doc.text(`Total: ${s.boxes.length} ${s.boxes.length === 1 ? "caja" : "cajas"} · ${all.length} líneas · ${all.reduce((a, { it }) => a + qty(it), 0)} unidades`, 14, y);
    y += 4;

    const body = [];
    s.boxes.forEach((b, bi) => {
      body.push([{ content: `CAJA ${bi + 1} / ${s.boxes.length}${b.label ? " · " + b.label : ""}${b.weight ? " · " + b.weight + " kg" : ""}`, colSpan: 5,
        styles: { fillColor: [230, 236, 245], fontStyle: "bold" } }]);
      const items = b.items.filter(isFilled);
      if (!items.length) body.push(["", "", "(caja vacía)", "", ""]);
      items.forEach((it, ii) => body.push([`${bi + 1}.${ii + 1}`, String(qty(it)), it.description, it.ref, ""]));
    });
    doc.autoTable({
      startY: y,
      head: [["#", "Cant.", "Descripción del material", "Referencia / Nº serie", "Devuelto"]],
      body,
      theme: "grid",
      styles: { fontSize: 9, cellPadding: 1.6 },
      headStyles: { fillColor: [16, 35, 63] },
      columnStyles: { 0: { cellWidth: 12 }, 1: { cellWidth: 14, halign: "center" }, 3: { cellWidth: 45 }, 4: { cellWidth: 20 } },
      margin: { left: 14, right: 14, bottom: 16 },
    });
    signatures(doc, doc.lastAutoTable.finalY + 12, ["Empacado por", "Transportista", "Recibido en destino"]);
    pdfFooter(doc, s);
    doc.save(`Manifiesto_${fileSafe(s.projectNumber || s.projectName)}_${s.date || today()}.pdf`);
    toast("Manifiesto generado");
  }

  function pdfReturn(s) {
    const doc = new jsPDF({ unit: "mm", format: "a4" });
    let y = pdfHeader(doc, s, "INFORME DE RETORNO DE MATERIAL");
    const all = itemsOf(s);
    const sent = all.reduce((a, { it }) => a + qty(it), 0);
    const miss = all.reduce((a, { it }) => a + missingQty(it), 0);
    const missing = all.filter(({ it }) => missingQty(it) > 0);

    doc.autoTable({
      startY: y, theme: "plain", styles: { fontSize: 10, cellPadding: 1.2 },
      columnStyles: { 0: { fontStyle: "bold", cellWidth: 42 }, 2: { fontStyle: "bold", cellWidth: 38 } },
      body: [
        ["Fecha de retorno", fmtDate(s.returnDate) || "—", "Revisado por", s.returnBy || "—"],
        ["Unidades enviadas", String(sent), "Unidades devueltas", String(sent - miss)],
        [{ content: "Unidades que faltan", styles: { textColor: miss ? [198, 40, 40] : [26, 127, 55] } },
          { content: String(miss), styles: { fontStyle: "bold", textColor: miss ? [198, 40, 40] : [26, 127, 55] } },
          "Estado", miss ? "INCOMPLETO" : "COMPLETO"],
      ],
    });
    y = doc.lastAutoTable.finalY + 6;

    doc.setFont("helvetica", "bold"); doc.setFontSize(12);
    doc.setTextColor(miss ? 198 : 26, miss ? 40 : 127, miss ? 40 : 55);
    doc.text(miss ? `MATERIAL QUE FALTA (${missing.length} líneas)` : "No falta ningún material", 14, y);
    doc.setTextColor(0);
    y += 3;
    if (missing.length) {
      doc.autoTable({
        startY: y,
        head: [["Caja", "Material", "Referencia", "Enviado", "Devuelto", "Falta", "Nota"]],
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
    doc.setFont("helvetica", "bold"); doc.setFontSize(12); doc.text("Detalle completo", 14, y); y += 3;
    const body = [];
    s.boxes.forEach((b, bi) => {
      const items = b.items.filter(isFilled);
      if (!items.length) return;
      body.push([{ content: `CAJA ${bi + 1} / ${s.boxes.length}${b.label ? " · " + b.label : ""}`, colSpan: 6, styles: { fillColor: [230, 236, 245], fontStyle: "bold" } }]);
      items.forEach((it) => {
        const m = missingQty(it);
        body.push([it.description, it.ref, String(qty(it)), String(returnedQty(it)),
          { content: m ? String(m) : "OK", styles: { textColor: m ? [198, 40, 40] : [26, 127, 55], fontStyle: "bold" } }, it.note || ""]);
      });
    });
    doc.autoTable({
      startY: y,
      head: [["Material", "Referencia", "Enviado", "Devuelto", "Falta", "Nota"]],
      body, theme: "grid",
      styles: { fontSize: 9, cellPadding: 1.5 },
      headStyles: { fillColor: [16, 35, 63] },
      columnStyles: { 2: { cellWidth: 16, halign: "center" }, 3: { cellWidth: 17, halign: "center" }, 4: { cellWidth: 13, halign: "center" } },
      margin: { left: 14, right: 14, bottom: 16 },
    });
    signatures(doc, doc.lastAutoTable.finalY + 12, ["Revisado por", "Jefe de proyecto"]);
    pdfFooter(doc, s);
    doc.save(`Retorno_${fileSafe(s.projectNumber || s.projectName)}_${s.returnDate || today()}.pdf`);
    toast("Informe de retorno generado");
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
      let msg = `La copia tiene ${data.shipments.length} envíos (${nuevos.length} nuevos, ${repes} ya existen).`;
      if (repes) msg += "\n\nAceptar: añadir los nuevos y ACTUALIZAR los que ya existen.\nCancelar: no importar nada.";
      else msg += "\n\n¿Importar?";
      if (!confirm(msg)) return;
      data.shipments.forEach((s) => {
        const i = db.shipments.findIndex((x) => x.id === s.id);
        if (i >= 0) db.shipments[i] = s; else db.shipments.push(s);
      });
      save(); route(); toast("Copia importada");
    } catch (err) {
      alert("No se pudo leer el archivo. ¿Es una copia exportada desde esta app?");
    }
  });

  route();
})();
