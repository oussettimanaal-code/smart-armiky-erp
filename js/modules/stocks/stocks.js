// ===== Module 4 : Gestion des stocks et entrepôts =====
(function () {
  const F = ERP.fmt;
  const MOVE_SELECT = "*, products(reference, designation, unit), warehouses(code, name), profiles(full_name, username)";

  async function dashboard(ctx) {
    const [k, d] = await Promise.all([ERP.kpi("stocks"), ERP.db.call("dashboard_data")]);
    ctx.body.innerHTML = ERP.kpiCards([
      { label: "Valeur totale du stock", value: F.compactMoney(k.valeur_stock), hint: "Au coût moyen pondéré" },
      { label: "Stock disponible", value: F.compact(k.stock_disponible) + "<small>unités</small>", hint: "Toutes unités confondues" },
      { label: "Articles en rupture", value: F.num(k.articles_en_rupture), tone: k.articles_en_rupture ? "danger" : "success", href: "#/stocks/alertes" },
      { label: "Articles sous le seuil", value: F.num(k.articles_sous_seuil), tone: k.articles_sous_seuil ? "warning" : "success", href: "#/stocks/alertes" },
      { label: "Rotation des stocks", value: F.num(k.rotation_stocks, 2) + "<small>/ an</small>", hint: "Sorties 12 mois / valeur du stock" },
    ]) + `<div class="grid grid-2">
      <div class="card"><div class="card-head"><h3>Évolution de la valeur du stock</h3></div><div class="card-body" id="s-evo"></div></div>
      <div class="card"><div class="card-head"><h3>Valeur par entrepôt</h3></div><div class="card-body" id="s-wh"></div></div></div>`;
    const s = d.series.stock || [];
    ERP.chart.line(ctx.body.querySelector("#s-evo"), { labels: s.map((x) => F.month(x.mois)), series: [{ name: "Valeur", values: s.map((x) => x.valeur) }], format: (v) => F.money(v, 0) });
    ERP.chart.hbar(ctx.body.querySelector("#s-wh"), { labels: (k.par_entrepot || []).map((x) => x.entrepot), values: (k.par_entrepot || []).map((x) => x.valeur), format: (v) => F.compactMoney(v) });
  }

  // ---------------------------------------------------------------
  // Mouvements manuels et transferts
  // ---------------------------------------------------------------
  function manualMove(presets = {}, onDone) {
    ERP.form.open({
      title: "Entrée / sortie de stock", submitLabel: "Enregistrer le mouvement",
      intro: "Les réceptions, consommations et livraisons sont enregistrées automatiquement par les autres modules. Utilisez ce formulaire pour les entrées et sorties hors flux (échantillons, casse, régularisation).",
      values: presets,
      fields: [
        { key: "product_id", label: "Article", type: "fk", lookup: "products", required: true, full: true },
        { key: "warehouse_id", label: "Entrepôt", type: "fk", lookup: "warehouses", required: true },
        { key: "movement_type", label: "Type", type: "select", required: true, default: "entree",
          options: [{ value: "entree", label: "Entrée (+)" }, { value: "sortie", label: "Sortie (−)" }, { value: "rebut", label: "Mise au rebut (−)" }, { value: "ajustement", label: "Ajustement (+/−)" }] },
        { key: "quantity", label: "Quantité", type: "number", required: true, help: "Pour un ajustement, saisissez une valeur négative pour diminuer le stock",
          validate: (v, a) => (v === 0 ? "La quantité ne peut pas être nulle" : a.movement_type !== "ajustement" && v < 0 ? "Saisissez une quantité positive" : "") },
        { key: "lot_number", label: "N° de lot" }, { key: "serial_number", label: "N° de série" },
        { key: "notes", label: "Motif", type: "textarea", required: true },
      ],
      onSubmit: async (v) => {
        // Sorties et rebuts négatifs ; ajustement avec le signe saisi
        const qty = v.movement_type === "ajustement" ? v.quantity
          : (["sortie", "rebut"].includes(v.movement_type) ? -1 : 1) * Math.abs(v.quantity);
        await ERP.db.insert("stock_movements", { ...v, quantity: qty });
        ERP.toast("Mouvement enregistré, stock mis à jour");
        onDone && onDone();
      },
    });
  }

  function transfer(presets = {}, onDone) {
    ERP.form.open({
      title: "Transfert entre entrepôts", submitLabel: "Transférer", values: presets,
      fields: [
        { key: "product_id", label: "Article", type: "fk", lookup: "products", required: true, full: true },
        { key: "from", label: "Entrepôt de départ", type: "fk", lookup: "warehouses", required: true },
        { key: "to", label: "Entrepôt d'arrivée", type: "fk", lookup: "warehouses", required: true, validate: (v, a) => (v && v === a.from ? "Choisissez un autre entrepôt" : "") },
        { key: "qty", label: "Quantité", type: "number", min: 0.001, required: true },
        { key: "lot", label: "N° de lot" },
        { key: "notes", label: "Motif", full: true },
      ],
      onSubmit: async (v) => {
        await ERP.run("stock_transfer", { p_product_id: v.product_id, p_from: v.from, p_to: v.to, p_qty: v.qty, p_lot: v.lot, p_notes: v.notes }, "Transfert effectué");
        onDone && onDone();
      },
    });
  }

  const movementsCfg = (fixed = [], extra = {}) => ({
    title: "Mouvements de stock", table: "stock_movements", select: MOVE_SELECT, module: "stocks",
    fixedFilters: fixed, defaultSort: { key: "movement_date", asc: false }, searchCols: ["lot_number", "serial_number", "notes"],
    filters: [{ key: "movement_type", label: "Type", options: "movementType" }, { key: "warehouse_id", label: "Entrepôt", lookup: "warehouses" }],
    columns: [
      { key: "movement_date", label: "Date", type: "datetime" },
      ERP.COL.product(),
      { key: "movement_type", label: "Type", type: "enum", enum: "movementType" },
      { key: "quantity", label: "Quantité", render: (r) => `<span style="color:${r.quantity < 0 ? "var(--danger)" : "var(--success)"};font-weight:600">${r.quantity > 0 ? "+" : ""}${F.qty(r.quantity)}</span>` },
      { key: "warehouses.code", label: "Entrepôt", render: (r) => ERP.esc(r.warehouses?.code) },
      { key: "lot_number", label: "Lot" },
      { key: "notes", label: "Origine" },
      { key: "profiles.full_name", label: "Par", render: (r) => ERP.esc(r.profiles?.full_name || r.profiles?.username || "Système") },
    ],
    ...extra,
  });

  // ---------------------------------------------------------------
  // État du stock (fiche article)
  // ---------------------------------------------------------------
  function stockDetail(row) {
    ERP.drawer({
      title: row.reference, subtitle: ERP.esc(row.designation) + ` · Stock total <strong>${F.qty(row.quantity)} ${ERP.esc(row.unit)}</strong> · ${F.money(row.stock_value)}`,
      badge: ERP.badge(row.stock_status),
      actions: ERP.can("stocks", "write") ? [
        { label: "Entrée / sortie", icon: "plus", run: (close) => manualMove({ product_id: row.product_id }, close) },
        { label: "Transfert", icon: "swap", run: (close) => transfer({ product_id: row.product_id }, close) },
      ] : [],
      tabs: [
        { label: "Par entrepôt", render: async (el) => {
          const rows = await ERP.db.all("v_stock_by_warehouse", { filters: [{ col: "product_id", val: row.product_id }], order: "warehouse_code", asc: true });
          const c = document.createElement("div"); c.className = "card";
          c.appendChild(ERP.simpleTable([{ key: "warehouse_code", label: "Entrepôt", type: "main", sub: (r) => r.warehouse_name },
            { key: "warehouse_type", label: "Type", type: "enum", enum: "warehouseType" }, { key: "quantity", label: "Quantité", type: "qty" }, { key: "stock_value", label: "Valeur", type: "money" }], rows, { empty: "Aucun stock" }));
          el.appendChild(c);
          el.insertAdjacentHTML("beforeend", `<div class="card card-body" style="margin-top:14px">${ERP.props([
            ["Seuil minimum", F.qty(row.min_stock)], ["Quantité de réapprovisionnement", F.qty(row.reorder_qty)], ["Coût moyen", F.money(row.unit_cost, 4)], ["Type", ERP.enumLabel("productType", row.type)]])}</div>`);
        } },
        { label: "Mouvements", render: (el) => ERP.subList(el, movementsCfg([{ col: "product_id", val: row.product_id }])) },
        { label: "Lots", render: async (el) => {
          const moves = await ERP.db.all("stock_movements", { select: "lot_number, quantity, warehouses(code)", filters: [{ col: "product_id", val: row.product_id }, { col: "lot_number", op: "neq", val: "" }], from: 0, to: 4999 });
          const lots = {};
          moves.filter((m) => m.lot_number).forEach((m) => { const k = m.lot_number + "|" + m.warehouses.code; lots[k] = (lots[k] || 0) + Number(m.quantity); });
          const rows = Object.entries(lots).filter(([, q]) => Math.abs(q) > 0.0001).map(([k, q]) => ({ lot: k.split("|")[0], wh: k.split("|")[1], q }));
          const c = document.createElement("div"); c.className = "card";
          c.appendChild(ERP.simpleTable([{ key: "lot", label: "Lot", type: "main", render: (r) => `<a href="#/stocks/tracabilite?lot=${encodeURIComponent(r.lot)}">${ERP.esc(r.lot)}</a>` }, { key: "wh", label: "Entrepôt" }, { key: "q", label: "Quantité en stock", type: "qty" }], rows, { empty: "Aucun lot en stock" }));
          el.appendChild(c);
        } },
      ],
    });
  }

  function stockPage(alerts) {
    return (ctx) => ERP.crud(ctx.body, {
      title: alerts ? "Alertes de stock" : "État du stock", table: "v_stock", module: "stocks",
      fixedFilters: alerts ? [{ col: "stock_status", op: "neq", val: "ok" }, { col: "min_stock", op: "gt", val: 0 }] : [],
      searchCols: ["reference", "designation"], defaultSort: { key: alerts ? "stock_status" : "reference", asc: true },
      filters: [{ key: "type", label: "Type", options: "productType" },
        !alerts && { key: "stock_status", label: "État", options: [{ value: "ok", label: "Disponible" }, { value: "sous_seuil", label: "Sous le seuil" }, { value: "rupture", label: "Rupture" }] }].filter(Boolean),
      columns: [
        { key: "reference", label: "Référence", type: "main", sub: (r) => r.designation },
        { key: "type", label: "Type", type: "enum", enum: "productType" },
        { key: "quantity", label: "Stock", render: (r) => `${F.qty(r.quantity)} <span class="muted small">${ERP.esc(r.unit)}</span>`, align: "right" },
        { key: "min_stock", label: "Seuil mini", type: "qty" },
        { key: "unit_cost", label: "Coût moyen", type: "money", digits: 2 },
        { key: "stock_value", label: "Valeur", type: "money" },
        { key: "stock_status", label: "État", type: "status" },
      ],
      detail: stockDetail,
      toolbar: alerts ? [{ label: "Générer les demandes d'achat", icon: "achats", kind: "primary", module: "achats",
        run: async (c) => {
          const n = await ERP.run("create_replenishment_requests", {});
          ERP.toast(n ? `${n} demande(s) d'achat créée(s) pour les articles achetés sous le seuil` : "Aucune nouvelle demande : les articles sont déjà en commande", n ? "success" : "warning");
          c.reload();
        } }] : [
        { label: "Entrée / sortie", icon: "plus", run: (c) => manualMove({}, c.reload) },
        { label: "Transfert", icon: "swap", run: (c) => transfer({}, c.reload) },
      ],
      emptyText: alerts ? "Aucun article sous son seuil d'alerte" : "Aucun article",
    });
  }

  // ---------------------------------------------------------------
  // Inventaires physiques
  // ---------------------------------------------------------------
  function inventoryDetail(row, ctx) {
    const editable = row.status === "brouillon" && ERP.can("stocks", "write");
    ERP.drawer({
      title: "Inventaire " + row.number, subtitle: `${ERP.esc(row.warehouses?.name)} · ${F.date(row.count_date)}`, badge: ERP.badge(row.status),
      actions: editable ? [
        { label: "Charger le stock théorique", icon: "refresh", run: async (close) => {
          const n = await ERP.run("inventory_prepare", { p_inventory_id: row.id }); ERP.toast(`${n} ligne(s) préparée(s)`); close(); inventoryDetail(row, ctx); } },
        { label: "Valider l'inventaire", icon: "check", kind: "primary", run: async (close) => {
          if (!(await ERP.confirm("Valider l'inventaire ? Les écarts seront enregistrés en mouvements d'ajustement. Les lignes non comptées sont ignorées."))) return;
          const n = await ERP.run("inventory_validate", { p_inventory_id: row.id }); ERP.toast(`Inventaire validé — ${n} écart(s) régularisé(s)`); close(); ctx.reload(); } },
      ] : [],
      tabs: [{ label: "Comptage", render: (el) => ERP.subList(el, {
        table: "inventory_count_items", select: "*, products(reference, designation, unit)", module: "stocks",
        fixedFilters: [{ col: "inventory_count_id", val: row.id }], defaultSort: { key: "id", asc: true }, pageSize: 100,
        itemLabel: "ligne de comptage",
        columns: [ERP.COL.product(), { key: "system_qty", label: "Théorique", type: "qty" }, { key: "counted_qty", label: "Compté", type: "qty" },
          { key: "ecart", label: "Écart", render: (r) => r.counted_qty === null ? '<span class="muted">non compté</span>' : (() => { const e = r.counted_qty - r.system_qty; return `<strong style="color:${e < 0 ? "var(--danger)" : e > 0 ? "var(--success)" : "inherit"}">${e > 0 ? "+" : ""}${F.qty(e)}</strong>`; })() }],
        fields: [{ key: "counted_qty", label: "Quantité comptée", type: "number", min: 0, required: true }],
        create: false, edit: editable,
        emptyText: "Cliquez sur « Charger le stock théorique » pour préparer les lignes",
      }) }],
    });
  }

  // ---------------------------------------------------------------
  // Traçabilité par lot / numéro de série
  // ---------------------------------------------------------------
  async function traceability(ctx) {
    ctx.body.innerHTML = `<div class="card card-body"><div class="row">
      <input class="input" id="lot" placeholder="N° de lot ou de série (ex. OF-2026-00012…)" style="max-width:380px" value="${ERP.esc(ctx.params.lot || "")}">
      <button class="btn btn-primary" id="go">${ERP.icon("search", 16)}Tracer</button></div></div><div id="trace" class="stack" style="margin-top:16px"></div>`;
    const go = async () => {
      const q = ctx.body.querySelector("#lot").value.trim().replace(/[,()*%\\]/g, "");
      const out = ctx.body.querySelector("#trace");
      if (!q) return;
      out.innerHTML = ERP.loadingHtml();
      const [moves, insp] = await Promise.all([
        ERP.db.all("stock_movements", { select: MOVE_SELECT, filters: [{ col: "or", op: "or", val: `lot_number.ilike.*${q}*,serial_number.ilike.*${q}*` }], order: "movement_date", asc: true, from: 0, to: 499 }),
        ERP.can("qualite") ? ERP.db.all("quality_inspections", { select: "*, products(reference, designation)", filters: [{ col: "lot_number", op: "ilike", val: q }], order: "id", asc: true }) : Promise.resolve([]),
      ]);
      out.innerHTML = `${ERP.card("Mouvements du lot", "", `${moves.length} mouvement(s)`, "t-moves")}${ERP.can("qualite") ? ERP.card("Contrôles qualité du lot", "", "", "t-insp") : ""}`;
      const mb = out.querySelector("#t-moves .card-body"); mb.className = "card-body flush";
      mb.appendChild(ERP.simpleTable(movementsCfg().columns, moves, { empty: "Aucun mouvement pour ce lot" }));
      if (ERP.can("qualite")) {
        const ib = out.querySelector("#t-insp .card-body"); ib.className = "card-body flush";
        ib.appendChild(ERP.simpleTable([{ key: "number", label: "Contrôle", type: "main" }, { key: "type", label: "Type", type: "enum", enum: "inspType" }, ERP.COL.product(),
          { key: "quantity_accepted", label: "Accepté", type: "qty" }, { key: "quantity_rejected", label: "Refusé", type: "qty" }, { key: "inspection_date", label: "Date", type: "datetime" }, { key: "status", label: "Statut", type: "status" }], insp, { empty: "Aucun contrôle pour ce lot" }));
      }
    };
    ctx.body.querySelector("#go").onclick = () => go().catch((e) => ERP.handleError(e));
    ctx.body.querySelector("#lot").addEventListener("keydown", (e) => { if (e.key === "Enter") go().catch((er) => ERP.handleError(er)); });
    if (ctx.params.lot) go();
  }

  // ---------------------------------------------------------------
  // Articles et entrepôts
  // ---------------------------------------------------------------
  const productFields = [
    { key: "reference", label: "Référence", required: true },
    { key: "designation", label: "Désignation", required: true },
    { key: "type", label: "Type", type: "select", options: "productType", required: true },
    { key: "family", label: "Famille" },
    { key: "unit", label: "Unité", required: true, default: "pièce" },
    { key: "default_supplier_id", label: "Fournisseur principal", type: "fk", lookup: "suppliers",
      showIf: (v) => ["matiere_premiere", "composant", "piece_rechange"].includes(v.type) },
    { key: "section1", type: "section", label: "Prix et coûts" },
    { key: "unit_cost", label: "Coût unitaire (MAD)", type: "number", min: 0, default: 0, help: "Recalculé en coût moyen pondéré à chaque réception" },
    { key: "sale_price", label: "Prix de vente HT (MAD)", type: "number", min: 0, default: 0, showIf: (v) => v.type === "produit_fini" },
    { key: "section2", type: "section", label: "Approvisionnement et traçabilité" },
    { key: "min_stock", label: "Seuil d'alerte (stock minimum)", type: "number", min: 0, default: 0 },
    { key: "reorder_qty", label: "Quantité de réapprovisionnement", type: "number", min: 0, default: 0 },
    { key: "lead_time_days", label: "Délai d'approvisionnement (jours)", type: "number", min: 0, step: 1, default: 0 },
    { key: "lot_tracked", label: "Suivi par lot", type: "checkbox" },
    { key: "serial_tracked", label: "Suivi par n° de série", type: "checkbox" },
    { key: "active", label: "Article actif", type: "checkbox", default: true },
    { key: "description", label: "Description", type: "textarea" },
  ];

  ERP.registerModule({
    id: "stocks", label: "Stocks et entrepôts", icon: "stocks", perm: "stocks", section: "operations",
    pages: [
      { id: "tableau", label: "Vue d'ensemble", title: "Stocks — vue d'ensemble", render: dashboard },
      { id: "etat", label: "État du stock", subtitle: "Stock consolidé par article (tous entrepôts)", render: stockPage(false) },
      { id: "entrepot", label: "Stock par entrepôt", render: (ctx) => ERP.crud(ctx.body, {
        title: "Stock par entrepôt", table: "v_stock_by_warehouse", searchCols: ["reference", "designation"], defaultSort: { key: "reference", asc: true },
        filters: [{ key: "warehouse_id", label: "Entrepôt", lookup: "warehouses" }, { key: "type", label: "Type", options: "productType" }],
        columns: [{ key: "warehouse_code", label: "Entrepôt", type: "main", sub: (r) => r.warehouse_name }, { key: "reference", label: "Article", type: "main", sub: (r) => r.designation },
          { key: "quantity", label: "Quantité", type: "qty" }, { key: "unit", label: "Unité" }, { key: "stock_value", label: "Valeur", type: "money" }, { key: "updated_at", label: "Dernier mouvement", type: "datetime" }],
      }) },
      { id: "mouvements", label: "Mouvements", subtitle: "Journal inaltérable de toutes les entrées et sorties", render: (ctx) => ERP.crud(ctx.body, movementsCfg([], {
        toolbar: [{ label: "Entrée / sortie", icon: "plus", kind: "primary", run: (c) => manualMove({}, c.reload) }, { label: "Transfert", icon: "swap", run: (c) => transfer({}, c.reload) }],
      })) },
      { id: "inventaires", label: "Inventaires", title: "Inventaires physiques", render: (ctx) => ERP.crud(ctx.body, {
        title: "Inventaires", itemLabel: "inventaire", table: "inventory_counts", select: "*, warehouses(code, name)", module: "stocks",
        defaultSort: { key: "count_date", asc: false }, filters: [{ key: "status", label: "Statut", options: "inventoryStatus" }],
        columns: [{ key: "number", label: "N°", type: "main" }, { key: "warehouses.name", label: "Entrepôt", render: (r) => ERP.esc(r.warehouses?.name) },
          { key: "count_date", label: "Date", type: "date" }, { key: "validated_at", label: "Validé le", type: "datetime" }, { key: "status", label: "Statut", type: "status" }],
        fields: [{ key: "warehouse_id", label: "Entrepôt", type: "fk", lookup: "warehouses", required: true }, { key: "count_date", label: "Date du comptage", type: "date", default: ERP.today, required: true }, { key: "notes", label: "Notes", type: "textarea" }],
        create: true, edit: (r) => r.status === "brouillon", remove: (r) => r.status === "brouillon", detail: inventoryDetail,
        onSaved: (s, mode, c) => { if (mode === "create") ERP.db.get("inventory_counts", s.id, "*, warehouses(code, name)").then((r) => inventoryDetail(r, c)); },
      }) },
      { id: "alertes", label: "Alertes et seuils", title: "Alertes de stock", subtitle: "Articles en rupture ou sous leur seuil minimum", render: stockPage(true) },
      { id: "tracabilite", label: "Lots et traçabilité", title: "Traçabilité des lots et numéros de série", render: traceability },
      { id: "articles", label: "Articles", title: "Articles et références", render: (ctx) => ERP.crud(ctx.body, {
        title: "Articles", itemLabel: "article", table: "products", select: "*, suppliers(name)", openId: ctx.params.open,
        module: ERP.canAny(["stocks", "production", "achats"], "write") ? null : "stocks",
        searchCols: ["reference", "designation", "family"], defaultSort: { key: "reference", asc: true },
        filters: [{ key: "type", label: "Type", options: "productType" }, { key: "active", label: "Actif", options: [{ value: "true", label: "Actifs" }, { value: "false", label: "Inactifs" }], default: "true" }],
        columns: [{ key: "reference", label: "Référence", type: "main", sub: (r) => r.designation }, { key: "type", label: "Type", type: "enum", enum: "productType" },
          { key: "family", label: "Famille" }, { key: "unit", label: "Unité" }, { key: "unit_cost", label: "Coût", type: "money" }, { key: "sale_price", label: "Prix de vente", type: "money" },
          { key: "suppliers.name", label: "Fournisseur", render: (r) => ERP.esc(r.suppliers?.name || "—") }, { key: "lot_tracked", label: "Lot", type: "bool" }],
        fields: productFields, create: true, edit: true, remove: true,
      }) },
      { id: "entrepots", label: "Entrepôts", render: (ctx) => ERP.crud(ctx.body, {
        title: "Entrepôts", itemLabel: "entrepôt", table: "warehouses", module: "stocks", defaultSort: { key: "code", asc: true },
        columns: [{ key: "code", label: "Code", type: "main", sub: (r) => r.name }, { key: "type", label: "Type", type: "enum", enum: "warehouseType" },
          { key: "address", label: "Adresse" }, { key: "is_default", label: "Par défaut", type: "bool" }, { key: "active", label: "Actif", type: "bool" }],
        fields: [{ key: "code", label: "Code", required: true }, { key: "name", label: "Nom", required: true },
          { key: "type", label: "Type", type: "select", options: "warehouseType", required: true }, { key: "address", label: "Adresse" },
          { key: "is_default", label: "Entrepôt par défaut pour ce type", type: "checkbox", help: "Utilisé automatiquement par les flux (réception, production, livraison)" },
          { key: "active", label: "Actif", type: "checkbox", default: true }],
        create: true, edit: true, remove: true,
      }) },
    ],
  });

  ERP.stocks = { manualMove, transfer, movementsCfg };
})();
