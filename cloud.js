/* Base de datos compartida con Supabase.
 * Si config.js no tiene url/anonKey, la app sigue funcionando sola en el navegador (localStorage).
 * El modelo en memoria es el mismo de siempre ({ shipments: [ { boxes: [ { items: [] } ] } ] });
 * aquí se pasa a tablas (shipments, boxes, items) y se guardan solo las filas que cambian.
 */
window.Cloud = (function () {
  "use strict";
  const cfg = window.SUPABASE_CONFIG || {};
  const enabled = !!(cfg.url && cfg.anonKey && window.supabase && window.supabase.createClient);
  const sb = enabled ? window.supabase.createClient(cfg.url, cfg.anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  }) : null;

  const TABLES = ["shipments", "boxes", "items"];
  let synced = { shipments: new Map(), boxes: new Map(), items: new Map() }; // id -> JSON de la fila guardada
  let role = "pendiente";
  let me = null; // perfil del usuario conectado

  // ---------- Conversión modelo <-> filas ----------
  const num = (v) => { if (v === null || v === undefined || v === "") return null; const n = Number(v); return isFinite(n) ? n : null; };
  const str = (v) => (v === null || v === undefined ? "" : String(v));

  function shipmentRow(s) {
    return {
      id: s.id, project_name: str(s.projectName), project_number: str(s.projectNumber), destination: str(s.destination),
      address: str(s.address), project_manager: str(s.projectManager), packer: str(s.packer), ship_date: str(s.date),
      notes: str(s.notes), return_date: str(s.returnDate), return_by: str(s.returnBy),
    };
  }
  function boxRow(s, b, i) { return { id: b.id, shipment_id: s.id, position: i, label: str(b.label), weight: str(b.weight) }; }
  function itemRow(s, b, it, i) {
    return {
      id: it.id, box_id: b.id, shipment_id: s.id, position: i, qty: num(it.qty), description: str(it.description),
      ref: str(it.ref), returned: num(it.returned), note: str(it.note),
    };
  }
  function flatten(db) {
    const out = { shipments: [], boxes: [], items: [] };
    db.shipments.forEach((s) => {
      out.shipments.push(shipmentRow(s));
      s.boxes.forEach((b, bi) => {
        out.boxes.push(boxRow(s, b, bi));
        b.items.forEach((it, ii) => out.items.push(itemRow(s, b, it, ii)));
      });
    });
    return out;
  }
  // Solo las columnas que escribe la app (sin las de registro: created_by, returned_by…)
  const COLS = {
    shipments: Object.keys(shipmentRow({})),
    boxes: Object.keys(boxRow({}, {}, 0)),
    items: Object.keys(itemRow({}, {}, {}, 0)),
  };
  function key(table, row) { return JSON.stringify(COLS[table].map((c) => (row[c] === undefined ? null : row[c]))); }

  function assemble(rows) {
    const boxesBy = {}, itemsBy = {};
    rows.items.sort((a, b) => a.position - b.position).forEach((r) => {
      (itemsBy[r.box_id] = itemsBy[r.box_id] || []).push({
        id: r.id, qty: r.qty === null ? "" : Number(r.qty), description: r.description, ref: r.ref,
        returned: r.returned === null ? null : Number(r.returned), note: r.note,
        _returnedBy: r.returned_by, _returnedAt: r.returned_at,
      });
    });
    rows.boxes.sort((a, b) => a.position - b.position).forEach((r) => {
      (boxesBy[r.shipment_id] = boxesBy[r.shipment_id] || []).push({
        id: r.id, number: r.position + 1, label: r.label, weight: r.weight, items: itemsBy[r.id] || [],
      });
    });
    const shipments = rows.shipments
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
      .map((r) => ({
        id: r.id, createdAt: r.created_at, projectName: r.project_name, projectNumber: r.project_number,
        destination: r.destination, address: r.address, projectManager: r.project_manager, packer: r.packer,
        date: r.ship_date, notes: r.notes, returnDate: r.return_date, returnBy: r.return_by,
        boxes: boxesBy[r.id] || [],
        _meta: {
          createdBy: r.created_by, updatedBy: r.updated_by, updatedAt: r.updated_at,
          returnCheckedBy: r.return_checked_by, returnCheckedAt: r.return_checked_at,
        },
      }));
    return { shipments };
  }

  // ---------- Lectura ----------
  async function fetchAll(table, order) {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from(table).select("*").order(order || "id").range(from, from + 999);
      if (error) throw error;
      out.push(...data);
      if (data.length < 1000) break;
    }
    return out;
  }
  async function loadAll() {
    const [shipments, boxes, items] = await Promise.all([fetchAll("shipments"), fetchAll("boxes"), fetchAll("items")]);
    const rows = { shipments, boxes, items };
    synced = { shipments: new Map(), boxes: new Map(), items: new Map() };
    TABLES.forEach((tb) => rows[tb].forEach((r) => synced[tb].set(r.id, key(tb, r))));
    return assemble(rows);
  }
  async function loadProfiles() {
    const { data, error } = await sb.from("profiles").select("*").order("created_at");
    if (error) throw error;
    return data;
  }
  async function loadSetting(k) {
    const { data, error } = await sb.from("settings").select("value").eq("key", k).maybeSingle();
    if (error) throw error;
    return data ? data.value : null;
  }
  async function saveSetting(k, value) {
    const { error } = await sb.from("settings").upsert({ key: k, value });
    if (error) throw error;
  }

  // ---------- Escritura (solo lo que cambió) ----------
  let dirty = false, running = null, timer = null, lastDb = null;
  const listeners = new Set();
  let state = "saved"; // saved | saving | error
  function setState(s, err) { state = s; listeners.forEach((fn) => fn(s, err)); }

  function schedulePush(db) {
    lastDb = db; dirty = true; setState("saving");
    clearTimeout(timer); timer = setTimeout(flush, 700);
  }
  async function flush() {
    clearTimeout(timer);
    while (running) await running;
    if (!dirty || !lastDb) return;
    dirty = false;
    running = push(lastDb).then(() => { if (!dirty) setState("saved"); },
      (err) => { console.error(err); dirty = true; setState("error", err); clearTimeout(timer); timer = setTimeout(flush, 5000); })
      .finally(() => { running = null; });
    await running;
  }

  async function push(db) {
    const rows = flatten(db);
    const changed = {}, removed = {};
    TABLES.forEach((tb) => {
      const now = new Set();
      changed[tb] = rows[tb].filter((r) => { now.add(r.id); return synced[tb].get(r.id) !== key(tb, r); });
      removed[tb] = [...synced[tb].keys()].filter((id) => !now.has(id));
    });

    if (role === "jefe") {
      // El jefe de proyecto solo guarda el retorno, fila a fila
      const allowed = { shipments: ["return_date", "return_by"], items: ["returned", "note"] };
      for (const tb of ["shipments", "items"]) {
        for (const r of changed[tb]) {
          if (!synced[tb].has(r.id)) continue;
          const patch = {}; allowed[tb].forEach((c) => { patch[c] = r[c]; });
          const { error } = await sb.from(tb).update(patch).eq("id", r.id);
          if (error) throw error;
          synced[tb].set(r.id, key(tb, r));
        }
      }
      return;
    }

    // Altas y cambios: primero envíos, luego cajas, luego material
    for (const tb of TABLES) {
      for (let i = 0; i < changed[tb].length; i += 500) {
        const chunk = changed[tb].slice(i, i + 500);
        const { error } = await sb.from(tb).upsert(chunk);
        if (error) throw error;
        chunk.forEach((r) => synced[tb].set(r.id, key(tb, r)));
      }
    }
    // Bajas: al revés (material, cajas, envíos)
    for (const tb of [...TABLES].reverse()) {
      for (let i = 0; i < removed[tb].length; i += 200) {
        const ids = removed[tb].slice(i, i + 200);
        const { error } = await sb.from(tb).delete().in("id", ids);
        if (error) throw error;
        ids.forEach((id) => synced[tb].delete(id));
      }
    }
  }

  // ¿El cambio que llega por tiempo real es nuestro propio guardado?
  function isEcho(payload) {
    const tb = payload.table;
    if (!synced[tb]) return false;
    if (payload.eventType === "DELETE") return !synced[tb].has(payload.old && payload.old.id);
    return synced[tb].get(payload.new.id) === key(tb, payload.new);
  }

  function subscribe(onChange) {
    return sb.channel("etiquetas-db")
      .on("postgres_changes", { event: "*", schema: "public" }, (payload) => {
        if (TABLES.includes(payload.table) && isEcho(payload)) return;
        onChange(payload);
      })
      .subscribe();
  }

  return {
    enabled, sb,
    get role() { return role; }, set role(r) { role = r; },
    get me() { return me; }, set me(p) { me = p; },
    get state() { return state; },
    hasPending: () => dirty || !!running,
    onState: (fn) => listeners.add(fn),
    loadAll, loadProfiles, loadSetting, saveSetting, schedulePush, flush, subscribe,
  };
})();
