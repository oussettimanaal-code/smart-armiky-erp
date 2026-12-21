// ===== Module 3 : Achats et approvisionnement =====
(function () {
  const F = ERP.fmt;
  const PO_SELECT = "*, suppliers(id, code, name, lead_time_days)";
  const PR_SELECT = "*, products(reference, designation, unit, default_supplier_id), suppliers:suggested_supplier_id(name), production_orders(number)";

  async function dashboard(ctx) {
    const k = await ERP.kpi("achats");
    ctx.body.innerHTML = ERP.kpiCards([
      { label: "Commandes en cours", value: F.num(k.commandes_en_cours), hint: "Envoyées, en attente de réception", href: "#/achats/commandes" },
      { label: "Demandes à traiter", value: F.num(k.demandes_a_traiter), tone: k.demandes_a_traiter ? "warning" : "success", href: "#/achats/demandes" },
      { label: "Dépenses d'achat", value: F.compactMoney(k.depenses_achat), hint: "Commandes de l'année (HT)" },
      { label: "Délai moyen d'approvisionnement", value: F.num(k.delai_moyen_jours, 1) + "<small>jours</small>", hint: "De la commande à la réception" },
      { label: "Livraisons à temps", value: F.pct(k.taux_livraison_a_temps), tone: k.taux_livraison_a_temps >= 90 ? "success" : k.taux_livraison_a_temps >= 75 ? "warning" : "danger" },
    ]) + `<div class="card"><div class="card-head"><h3>Performance des fournisseurs</h3><span class="hint">Score = 50 % ponctualité + 50 % évaluation</span></div><div class="card-body flush" id="a-sup"></div></div>`;
    ctx.body.querySelector("#a-sup").appendChild(ERP.simpleTable([
      { key: "fournisseur", label: "Fournisseur", type: "main" },
      { key: "commandes", label: "Commandes", type: "num" },
      { key: "a_temps_pct", label: "Livraisons à temps", render: (r) => r.a_temps_pct === null ? "—" : ERP.progress(r.a_temps_pct) },
      { key: "note", label: "Évaluation", render: (r) => r.note ? F.num(r.note, 2) + " / 5" : "—", align: "right" },
      { key: "taux_nc", label: "Refus réception", type: "pct", digits: 2 },
      { key: "score", label: "Score", render: (r) => `<span class="badge ${r.score >= 80 ? "success" : r.score >= 65 ? "warning" : "danger"} plain">${F.num(r.score, 0)} / 100</span>`, align: "right" },
    ], k.fournisseurs || []));
  }

  // ---------------------------------------------------------------
  // Demandes d'achat
  // ---------------------------------------------------------------
  async function createPoFromRequests(onDone) {
    const reqs = await ERP.db.all("purchase_requests", { select: PR_SELECT, filters: [{ col: "status", op: "in", val: ["soumise", "approuvee"] }], order: "needed_date", asc: true });
    if (!reqs.length) return ERP.toast("Aucune demande soumise ou approuvée", "warning");
    const sups = await ERP.db.options("suppliers", { ...ERP.LOOKUPS.suppliers, filters: [{ col: "active", val: true }] });
    // Fournisseur proposé : le plus fréquent parmi les demandes
    const counts = {};
    reqs.forEach((r) => { const s = r.suggested_supplier_id || r.products?.default_supplier_id; if (s) counts[s] = (counts[s] || 0) + 1; });
    const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
    await ERP.pickRows({
      title: "Créer une commande fournisseur", submitLabel: "Créer la commande",
      intro: "Les demandes cochées sont regroupées par article dans une seule commande. Le prix proposé est le dernier prix payé à ce fournisseur, sinon le coût standard.",
      extraFields: [{ key: "supplier_id", label: "Fournisseur", type: "select", options: sups, required: true, default: best ? Number(best) : undefined, full: true }],
      columns: [
        { key: "number", label: "Demande", type: "main", sub: (r) => ERP.enumLabel("prSource", r.source) },
        ERP.COL.product(),
        { key: "quantity", label: "Quantité", type: "qty" },
        { key: "needed_date", label: "Besoin le", type: "date" },
        { key: "suppliers.name", label: "Fournisseur suggéré", render: (r) => ERP.esc(r.suppliers?.name || "—") },
      ],
      rows: reqs,
      onSubmit: async (picked, extra) => {
        const id = await ERP.run("create_po_from_requests", { p_request_ids: picked.map((r) => r.id), p_supplier_id: Number(extra.supplier_id) }, "Commande fournisseur créée (brouillon)");
        onDone && onDone();
        const po = await ERP.db.get("purchase_orders", id, PO_SELECT);
        poDetail(po, null);
      },
    });
  }

  const requestsPage = (ctx) => ERP.crud(ctx.body, {
    title: "Demandes d'achat", itemLabel: "demande d'achat", table: "purchase_requests", select: PR_SELECT,
    module: ERP.canAny(["achats", "production", "stocks", "maintenance"], "write") ? null : "achats",
    searchCols: ["number", "notes"], defaultSort: { key: "created_at", asc: false },
    filters: [{ key: "status", label: "Statut", options: "prStatus" }, { key: "source", label: "Origine", options: "prSource" }],
    columns: [
      { key: "number", label: "N°", type: "main", sub: (r) => r.production_orders ? "Pour " + r.production_orders.number : ERP.enumLabel("prSource", r.source) },
      ERP.COL.product(),
      { key: "quantity", label: "Quantité", render: (r) => `${F.qty(r.quantity)} <span class="muted small">${ERP.esc(r.products?.unit || "")}</span>`, align: "right" },
      { key: "needed_date", label: "Besoin le", type: "date" },
      { key: "suppliers.name", label: "Fournisseur suggéré", render: (r) => ERP.esc(r.suppliers?.name || "—") },
      { key: "status", label: "Statut", type: "status" },
    ],
    fields: [
      { key: "product_id", label: "Article", type: "fk", required: true, full: true, lookup: { ...ERP.LOOKUPS.products, filters: [{ col: "type", op: "in", val: ["matiere_premiere", "composant", "piece_rechange"] }] } },
      { key: "quantity", label: "Quantité", type: "number", min: 0.001, required: true },
      { key: "needed_date", label: "Date de besoin", type: "date", default: () => ERP.addDays(ERP.today(), 14) },
      { key: "suggested_supplier_id", label: "Fournisseur suggéré", type: "fk", lookup: "suppliers" },
      { key: "source", label: "Origine", type: "select", options: "prSource", default: "manuel", required: true },
      { key: "notes", label: "Justification", type: "textarea" },
    ],
    create: true, edit: (r) => ["brouillon", "soumise"].includes(r.status), remove: (r) => ["brouillon", "soumise", "rejetee"].includes(r.status),
    toolbar: [{ label: "Créer une commande", icon: "achats", kind: "navy", module: "achats", run: (c) => createPoFromRequests(c.reload) }],
    rowActions: [
      { label: "Approuver", icon: "check", primary: true, module: "achats", when: (r) => r.status === "soumise", run: async (r, c) => { await ERP.setStatus("purchase_requests", r, "approuvee"); c.reload(); } },
      { label: "Rejeter", icon: "x", danger: true, module: "achats", when: (r) => ["soumise", "approuvee"].includes(r.status), run: async (r, c) => { if (await ERP.setStatus("purchase_requests", r, "rejetee", { confirm: "Rejeter cette demande d'achat ?" })) c.reload(); } },
    ],
  });

  // ---------------------------------------------------------------
  // Commandes fournisseurs
  // ---------------------------------------------------------------
  async function receive(po, onDone) {
    const [items, whs] = await Promise.all([
      ERP.db.all("purchase_order_items", { select: "*, products(reference, designation, unit, lot_tracked)", filters: [{ col: "purchase_order_id", val: po.id }], order: "id", asc: true }),
      ERP.db.options("warehouses", { ...ERP.LOOKUPS.warehouses, filters: [{ col: "type", op: "in", val: ["matieres", "pieces_rechange", "quarantaine"] }] }),
    ]);
    const open = items.filter((i) => i.quantity - i.received_qty > 0);
    const wrap = document.createElement("div");
    wrap.innerHTML = `<div class="callout" style="margin-bottom:12px">Les quantités saisies entrent en stock et un <strong>contrôle qualité à réception</strong> est créé pour chaque ligne. Laissez 0 pour une ligne non livrée.</div>
      <div class="form" style="margin-bottom:12px"><div class="field full"><label for="rc-wh">Entrepôt de réception</label>
      <select id="rc-wh">${whs.map((w) => `<option value="${w.value}" ${w.row.type === "matieres" ? "selected" : ""}>${ERP.esc(w.label)}</option>`).join("")}</select></div></div>
      <div class="table-wrap"><table class="data compact"><thead><tr><th>Article</th><th class="num">Commandé</th><th class="num">Déjà reçu</th><th class="num">Reçu maintenant</th><th>N° de lot</th></tr></thead><tbody>
      ${open.map((i) => `<tr><td><div class="cell-main">${ERP.esc(i.products.reference)}</div><div class="cell-sub">${ERP.esc(i.products.designation)}</div></td>
        <td class="num">${F.qty(i.quantity)}</td><td class="num">${F.qty(i.received_qty)}</td>
        <td><input class="input num" type="number" min="0" step="any" data-item="${i.id}" value="${i.quantity - i.received_qty}" style="width:120px"></td>
        <td><input class="input" data-lot="${i.id}" placeholder="${i.products.lot_tracked ? "auto si vide" : "facultatif"}" style="width:150px"></td></tr>`).join("")}
      </tbody></table></div>`;
    ERP.modal({
      title: "Réception de la commande " + po.number, size: "lg", body: wrap,
      actions: [{ label: "Annuler" }, { label: "Valider la réception", kind: "primary", onClick: async (close) => {
        const lines = open.map((i) => ({ item_id: i.id, quantity: Number(wrap.querySelector(`[data-item="${i.id}"]`).value) || 0, lot_number: wrap.querySelector(`[data-lot="${i.id}"]`).value.trim() || null }))
          .filter((l) => l.quantity > 0);
        const over = lines.find((l) => { const i = open.find((x) => x.id === l.item_id); return l.quantity > (i.quantity - i.received_qty) + i.quantity * 0.1; });
        if (!lines.length) return ERP.toast("Saisissez au moins une quantité reçue", "warning");
        if (over) return ERP.toast("Quantité supérieure à la commande (+10 % de tolérance maximum)", "error");
        try {
          const r = await ERP.run("receive_purchase_order", { p_po_id: po.id, p_warehouse_id: Number(wrap.querySelector("#rc-wh").value), p_lines: lines });
          ERP.toast(`${r.lines} ligne(s) entrée(s) en stock · ${r.inspections} contrôle(s) qualité créé(s)`, "success", "Réception enregistrée");
          close(); onDone && onDone();
        } catch (e) { ERP.handleError(e, "Réception"); }
      } }],
    });
  }

  function poDetail(row, ctx) {
    const reload = (close) => () => { close(); ctx && ctx.reload(); };
    const canA = ERP.can("achats", "write");
    const actions = [
      canA && row.status === "brouillon" && { label: "Envoyer au fournisseur", icon: "send", kind: "primary", run: async (close) => {
        if (!row.total_amount) return ERP.toast("La commande ne contient aucune ligne", "warning");
        await ERP.setStatus("purchase_orders", row, "envoyee", { message: "Commande envoyée" }); reload(close)(); } },
      ERP.canAny(["achats", "stocks"], "write") && ["envoyee", "partielle"].includes(row.status) && { label: "Réceptionner", icon: "inbox", kind: "primary", run: (close) => receive(row, reload(close)) },
      ERP.can("finance", "write") && ["recue", "partielle"].includes(row.status) && { label: "Saisir la facture", icon: "file", run: async (close) => invoicePo(row, reload(close)) },
      canA && ["brouillon", "envoyee"].includes(row.status) && { label: "Annuler", icon: "x", run: async (close) => { if (await ERP.setStatus("purchase_orders", row, "annulee", { confirm: "Annuler cette commande ?" })) reload(close)(); } },
    ];
    ERP.drawer({
      title: "Commande " + row.number, badge: ERP.badge(row.status),
      subtitle: `${ERP.esc(row.suppliers?.name)} · ${F.date(row.order_date)} · Livraison prévue ${F.date(row.expected_date)} · <strong>${F.money(row.total_amount)}</strong> HT`,
      actions,
      tabs: [
        { label: "Lignes", render: (el) => ERP.subList(el, {
          table: "purchase_order_items", select: "*, products(reference, designation, unit)", module: "achats",
          fixedFilters: [{ col: "purchase_order_id", val: row.id }], defaultSort: { key: "id", asc: true }, pageSize: 50,
          itemLabel: "ligne", createLabel: "Ajouter une ligne",
          columns: [ERP.COL.product(), { key: "quantity", label: "Commandé", type: "qty" }, { key: "received_qty", label: "Reçu", type: "qty" },
            { key: "unit_price", label: "Prix unitaire", type: "money", digits: 4 }, { key: "line_total", label: "Total HT", type: "money" }],
          fields: [
            { key: "product_id", label: "Article", type: "fk", required: true, full: true, lookup: { ...ERP.LOOKUPS.products, filters: [{ col: "type", op: "in", val: ["matiere_premiere", "composant", "piece_rechange"] }] } },
            { key: "quantity", label: "Quantité", type: "number", min: 0.001, required: true },
            { key: "unit_price", label: "Prix unitaire HT", type: "number", min: 0, required: true },
          ],
          create: row.status === "brouillon", edit: row.status === "brouillon", remove: row.status === "brouillon",
        }) },
        { label: "Réceptions", render: (el) => ERP.subList(el, ERP.stocks.movementsCfg([{ col: "reference_type", val: "purchase_order" }, { col: "reference_id", val: row.id }], { toolbar: [], filters: [] })) },
        ERP.can("qualite") && { label: "Contrôles réception", render: (el) => ERP.subList(el, {
          table: "quality_inspections", select: "*, products(reference, designation)", fixedFilters: [{ col: "purchase_order_id", val: row.id }],
          columns: [{ key: "number", label: "Contrôle", type: "main" }, ERP.COL.product(), { key: "lot_number", label: "Lot" },
            { key: "quantity_accepted", label: "Accepté", type: "qty" }, { key: "quantity_rejected", label: "Refusé", type: "qty" }, { key: "status", label: "Statut", type: "status" }],
        }) },
        { label: "Informations", render: (el) => { el.innerHTML = `<div class="card card-body">${ERP.props([
          ["Fournisseur", ERP.esc(row.suppliers?.name)], ["Date de commande", F.date(row.order_date)], ["Livraison prévue", F.date(row.expected_date)],
          ["Reçue le", F.date(row.received_date)], ["Montant HT", F.money(row.total_amount)], ["Notes", ERP.esc(row.notes)]])}</div>`; } },
      ].filter(Boolean),
    });
  }

  function invoicePo(row, onDone) {
    ERP.form.open({
      title: "Facture fournisseur — " + row.number, submitLabel: "Enregistrer la facture",
      intro: "La facture est créée à partir des quantités réellement reçues et des prix de la commande.",
      fields: [{ key: "ref", label: "N° de facture du fournisseur", required: true, full: true }],
      onSubmit: async (v) => {
        const id = await ERP.run("invoice_purchase_order", { p_po_id: row.id, p_supplier_ref: v.ref }, "Facture fournisseur enregistrée");
        onDone && onDone();
        ERP.go("#/finance/fournisseurs?open=" + id);
      },
    });
  }

  const ordersPage = (ctx) => ERP.crud(ctx.body, {
    title: "Commandes fournisseurs", itemLabel: "commande fournisseur", table: "purchase_orders", select: PO_SELECT, module: "achats", openId: ctx.params.open,
    searchCols: ["number", "notes"], defaultSort: { key: "order_date", asc: false },
    filters: [{ key: "status", label: "Statut", options: "poStatus" }, { key: "supplier_id", label: "Fournisseur", lookup: "suppliers" }],
    columns: [
      { key: "number", label: "N°", type: "main", sub: (r) => r.suppliers?.name },
      { key: "order_date", label: "Commandée le", type: "date" },
      { key: "expected_date", label: "Prévue le", render: (r) => {
        const late = r.expected_date && r.expected_date < ERP.today() && ["envoyee", "partielle"].includes(r.status);
        return late ? `<span class="badge danger plain">${F.date(r.expected_date)} · retard</span>` : F.date(r.expected_date); } },
      { key: "received_date", label: "Reçue le", type: "date" },
      { key: "total_amount", label: "Montant HT", type: "money" },
      { key: "status", label: "Statut", type: "status" },
    ],
    fields: (mode) => [
      { key: "supplier_id", label: "Fournisseur", type: "fk", lookup: "suppliers", required: true, full: true, readonly: mode === "edit" },
      { key: "order_date", label: "Date de commande", type: "date", required: true, default: ERP.today },
      { key: "expected_date", label: "Livraison prévue", type: "date", validate: (v, a) => (v && v < a.order_date ? "Doit être après la date de commande" : "") },
      { key: "cost_center_id", label: "Centre de coût", type: "fk", lookup: "cost_centers" },
      { key: "notes", label: "Notes", type: "textarea" },
    ],
    create: true, edit: (r) => r.status === "brouillon", remove: (r) => r.status === "brouillon",
    detail: poDetail,
    onSaved: (s, mode, c) => { if (mode === "create") ERP.db.get("purchase_orders", s.id, PO_SELECT).then((r) => poDetail(r, c)); },
    rowActions: [
      { label: "Réceptionner", icon: "inbox", primary: true, allow: () => ERP.canAny(["achats", "stocks"], "write"),
        when: (r) => ["envoyee", "partielle"].includes(r.status), run: (r, c) => receive(r, c.reload) },
    ],
  });

  // ---------------------------------------------------------------
  // Fournisseurs et évaluations
  // ---------------------------------------------------------------
  const evalCfg = (supplierId) => ({
    title: "Évaluations", itemLabel: "évaluation", table: "supplier_evaluations", select: "*, suppliers(name)",
    module: ERP.canAny(["achats", "qualite"], "write") ? null : "achats",
    fixedFilters: supplierId ? [{ col: "supplier_id", val: supplierId }] : [],
    filters: supplierId ? [] : [{ key: "supplier_id", label: "Fournisseur", lookup: "suppliers" }],
    defaultSort: { key: "eval_date", asc: false },
    columns: [
      !supplierId && { key: "suppliers.name", label: "Fournisseur", render: (r) => ERP.esc(r.suppliers?.name) },
      { key: "eval_date", label: "Date", type: "date" },
      { key: "quality_score", label: "Qualité", type: "num" }, { key: "delay_score", label: "Délai", type: "num" },
      { key: "price_score", label: "Prix", type: "num" }, { key: "service_score", label: "Service", type: "num" },
      { key: "avg", label: "Moyenne", render: (r) => `<strong>${F.num((r.quality_score + r.delay_score + r.price_score + r.service_score) / 4, 2)}</strong> / 5`, align: "right" },
      { key: "comment", label: "Commentaire" },
    ].filter(Boolean),
    fields: [
      !supplierId && { key: "supplier_id", label: "Fournisseur", type: "fk", lookup: "suppliers", required: true, full: true },
      { key: "eval_date", label: "Date", type: "date", required: true, default: ERP.today },
      { key: "quality_score", label: "Qualité (1 à 5)", type: "number", min: 1, max: 5, step: 1, required: true },
      { key: "delay_score", label: "Respect des délais (1 à 5)", type: "number", min: 1, max: 5, step: 1, required: true },
      { key: "price_score", label: "Prix (1 à 5)", type: "number", min: 1, max: 5, step: 1, required: true },
      { key: "service_score", label: "Service (1 à 5)", type: "number", min: 1, max: 5, step: 1, required: true },
      { key: "comment", label: "Commentaire", type: "textarea" },
    ].filter(Boolean),
    create: true, edit: true, remove: true,
  });

  function supplierDetail(row) {
    ERP.drawer({
      title: row.name, subtitle: `${row.code} · ${ERP.esc(row.city || "")} ${ERP.esc(row.country || "")} · Délai ${row.lead_time_days} j`,
      badge: row.active ? ERP.badge("actif") : ERP.badge("inactif"),
      tabs: [
        { label: "Fiche", render: (el) => { el.innerHTML = `<div class="card card-body">${ERP.props([
          ["Contact", ERP.esc(row.contact_name)], ["E-mail", ERP.esc(row.email)], ["Téléphone", ERP.esc(row.phone)], ["Catégorie", ERP.esc(row.category)],
          ["Délai d'approvisionnement", row.lead_time_days + " jours"], ["Conditions de paiement", row.payment_terms_days + " jours"],
          ["Certifié ISO 9001", row.certified_iso9001 ? "Oui" : "Non"], ["Adresse", ERP.esc(row.address)], ["Notes", ERP.esc(row.notes)]])}</div>`; } },
        { label: "Commandes", render: (el) => ERP.subList(el, {
          table: "purchase_orders", fixedFilters: [{ col: "supplier_id", val: row.id }], defaultSort: { key: "order_date", asc: false },
          columns: [{ key: "number", label: "N°", type: "main" }, { key: "order_date", label: "Date", type: "date" }, { key: "expected_date", label: "Prévue", type: "date" },
            { key: "received_date", label: "Reçue", type: "date" }, { key: "total_amount", label: "Montant", type: "money" }, { key: "status", label: "Statut", type: "status" }],
        }) },
        { label: "Évaluations", render: (el) => ERP.subList(el, evalCfg(row.id)) },
        { label: "Articles fournis", render: (el) => ERP.subList(el, {
          table: "products", fixedFilters: [{ col: "default_supplier_id", val: row.id }], defaultSort: { key: "reference", asc: true },
          columns: [{ key: "reference", label: "Référence", type: "main", sub: (r) => r.designation }, { key: "unit_cost", label: "Coût", type: "money" }, { key: "lead_time_days", label: "Délai (j)", type: "num" }],
        }) },
      ],
    });
  }

  ERP.registerModule({
    id: "achats", label: "Achats", icon: "achats", perm: "achats", section: "operations",
    pages: [
      { id: "tableau", label: "Vue d'ensemble", title: "Achats — vue d'ensemble", render: dashboard },
      { id: "demandes", label: "Demandes d'achat", subtitle: "Demandes manuelles, issues du MRP, des seuils de stock ou de la maintenance", render: requestsPage },
      { id: "commandes", label: "Commandes fournisseurs", subtitle: "Création, envoi, réception et suivi des délais", render: ordersPage },
      { id: "fournisseurs", label: "Fournisseurs", render: (ctx) => ERP.crud(ctx.body, {
        title: "Fournisseurs", itemLabel: "fournisseur", table: "suppliers", module: "achats", openId: ctx.params.open,
        searchCols: ["name", "code", "city", "category"], defaultSort: { key: "name", asc: true },
        filters: [{ key: "active", label: "Statut", options: [{ value: "true", label: "Actifs" }, { value: "false", label: "Inactifs" }] }],
        columns: [{ key: "name", label: "Fournisseur", type: "main", sub: (r) => r.code }, { key: "category", label: "Catégorie" }, { key: "city", label: "Ville" },
          { key: "country", label: "Pays" }, { key: "lead_time_days", label: "Délai (j)", type: "num" }, { key: "certified_iso9001", label: "ISO 9001", type: "bool" }, { key: "active", label: "Actif", type: "bool" }],
        fields: [
          { key: "code", label: "Code", required: true }, { key: "name", label: "Raison sociale", required: true },
          { key: "category", label: "Catégorie" }, { key: "contact_name", label: "Contact" },
          { key: "email", label: "E-mail", type: "email" }, { key: "phone", label: "Téléphone", type: "tel" },
          { key: "city", label: "Ville" }, { key: "country", label: "Pays", default: "Maroc" },
          { key: "address", label: "Adresse", full: true },
          { key: "lead_time_days", label: "Délai d'approvisionnement (jours)", type: "number", min: 0, step: 1, default: 7, required: true },
          { key: "payment_terms_days", label: "Délai de paiement (jours)", type: "number", min: 0, max: 180, default: 30, required: true },
          { key: "certified_iso9001", label: "Certifié ISO 9001", type: "checkbox" },
          { key: "active", label: "Actif", type: "checkbox", default: true },
          { key: "notes", label: "Notes", type: "textarea" },
        ],
        create: true, edit: true, remove: true, detail: supplierDetail,
      }) },
      { id: "evaluations", label: "Évaluations", title: "Évaluation des fournisseurs", render: (ctx) => ERP.crud(ctx.body, evalCfg()) },
    ],
  });

  ERP.achats = { poDetail };
})();
