// ===== Accès aux données (Supabase) =====
// Toutes les lectures/écritures passent par ici : une seule façon de filtrer,
// trier, paginer et de remonter les erreurs. Les droits sont contrôlés par
// la base (RLS) ; ce module ne fait que transmettre.
(function () {
  const sb = () => ERP.sb;

  function check({ data, error, count }) {
    if (error) throw error;
    return { data, count };
  }

  // Applique une liste de filtres [{col, op, val}] à une requête
  function applyFilters(q, filters = []) {
    filters.forEach((f) => {
      if (f.val === undefined || f.val === "" || f.val === null && f.op !== "is") return;
      switch (f.op || "eq") {
        case "eq": q = q.eq(f.col, f.val); break;
        case "neq": q = q.neq(f.col, f.val); break;
        case "in": q = q.in(f.col, f.val); break;
        case "notin": q = q.not(f.col, "in", "(" + f.val.map((v) => `"${v}"`).join(",") + ")"); break;
        case "gt": q = q.gt(f.col, f.val); break;
        case "gte": q = q.gte(f.col, f.val); break;
        case "lt": q = q.lt(f.col, f.val); break;
        case "lte": q = q.lte(f.col, f.val); break;
        case "ilike": q = q.ilike(f.col, `%${f.val}%`); break;
        case "is": q = q.is(f.col, f.val); break;
        case "or": q = q.or(f.val); break;
      }
    });
    return q;
  }

  // Échappe la recherche pour le filtre "or" de PostgREST
  const cleanSearch = (s) => String(s).replace(/[,()*%\\]/g, " ").trim();

  ERP.db = {
    raw: sb,

    async list(table, { select = "*", filters = [], search, searchCols = [], order, asc = false, from, to, count = false } = {}) {
      let q = sb().from(table).select(select, count ? { count: "exact" } : undefined);
      q = applyFilters(q, filters);
      const s = search && cleanSearch(search);
      if (s && searchCols.length) q = q.or(searchCols.map((c) => `${c}.ilike.*${s}*`).join(","));
      if (order) q = q.order(order, { ascending: asc, nullsFirst: false });
      if (from !== undefined) q = q.range(from, to);
      const { data, count: c } = check(await q);
      return { rows: data || [], count: c };
    },

    async all(table, opts = {}) { return (await ERP.db.list(table, opts)).rows; },

    async get(table, id, select = "*", key = "id") {
      const { data } = check(await sb().from(table).select(select).eq(key, id).single());
      return data;
    },

    async insert(table, values) {
      const { data } = check(await sb().from(table).insert(values).select().single());
      ERP.emit("data-changed", { table, op: "insert" });
      return data;
    },

    async insertMany(table, rows) {
      const { data } = check(await sb().from(table).insert(rows).select());
      ERP.emit("data-changed", { table, op: "insert" });
      return data;
    },

    async update(table, id, values, key = "id") {
      const { data } = check(await sb().from(table).update(values).eq(key, id).select());
      if (!data || !data.length) {
        throw { code: "42501", message: "Modification refusée : enregistrement introuvable ou droits insuffisants." };
      }
      ERP.emit("data-changed", { table, op: "update" });
      return data[0];
    },

    async remove(table, id, key = "id") {
      const { data } = check(await sb().from(table).delete().eq(key, id).select());
      if (!data || !data.length) {
        throw { code: "42501", message: "Suppression refusée : droits insuffisants." };
      }
      ERP.emit("data-changed", { table, op: "delete" });
    },

    // Fonction PostgreSQL (opérations métier transactionnelles)
    async rpc(fn, args = {}) {
      const { data } = check(await sb().rpc(fn, args));
      ERP.emit("data-changed", { rpc: fn });
      return data;
    },

    // Lecture via fonction sans déclencher de rafraîchissement
    async call(fn, args = {}) {
      const { data } = check(await sb().rpc(fn, args));
      return data;
    },

    // Options de liste déroulante pour une clé étrangère (cache de 60 s)
    _cache: new Map(),
    async options(table, { value = "id", label, select = "*", filters = [], order } = {}) {
      const key = JSON.stringify([table, select, filters, order]);
      const hit = ERP.db._cache.get(key);
      if (hit && Date.now() - hit.t < 60000) return hit.v;
      const rows = await ERP.db.all(table, { select, filters, order: order || null, asc: true });
      const v = rows.map((r) => ({ value: r[value], label: label ? label(r) : r.name || r.code || r[value], row: r }));
      ERP.db._cache.set(key, { t: Date.now(), v });
      return v;
    },
    clearCache() { ERP.db._cache.clear(); },
  };

  ERP.on("data-changed", () => ERP.db.clearCache());

  // Libellés standards pour les clés étrangères fréquentes
  ERP.LOOKUPS = {
    products: { table: "products", select: "id,reference,designation,type,unit,sale_price,unit_cost", order: "reference", label: (r) => `${r.reference} — ${r.designation}` },
    customers: { table: "customers", select: "id,code,name,status", order: "name", label: (r) => `${r.name} (${r.code})` },
    suppliers: { table: "suppliers", select: "id,code,name", order: "name", label: (r) => `${r.name} (${r.code})` },
    warehouses: { table: "warehouses", select: "id,code,name,type", order: "code", label: (r) => `${r.code} — ${r.name}` },
    employees: { table: "employees", select: "id,matricule,first_name,last_name", order: "last_name", label: (r) => `${r.first_name} ${r.last_name}` },
    departments: { table: "departments", select: "id,code,name", order: "name", label: (r) => r.name },
    cost_centers: { table: "cost_centers", select: "id,code,name", order: "code", label: (r) => `${r.code} — ${r.name}` },
    machines: { table: "machines", select: "id,code,name", order: "code", label: (r) => `${r.code} — ${r.name}` },
    work_centers: { table: "work_centers", select: "id,code,name", order: "code", label: (r) => `${r.code} — ${r.name}` },
    bank_accounts: { table: "bank_accounts", select: "id,name", order: "name", label: (r) => r.name },
    profiles: { table: "profiles", select: "id,username,full_name", order: "username", label: (r) => r.full_name || r.username },
  };
})();
