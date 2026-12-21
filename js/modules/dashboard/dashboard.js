// ===== Tableau de bord général =====
// Toutes les valeurs viennent de la fonction PostgreSQL dashboard_data() :
// aucun chiffre n'est calculé ni inventé côté navigateur.
(function () {
  const F = ERP.fmt;

  async function render(ctx) {
    ctx.action("Actualiser", "refresh", () => draw(ctx));
    await draw(ctx);
    // Rafraîchit automatiquement après chaque opération (si la page est affichée)
    const off = ERP.on("data-changed", () => {
      if (ERP.currentPage !== ctx) return off();
      clearTimeout(ctx._t); ctx._t = setTimeout(() => draw(ctx), 800);
    });
  }

  async function draw(ctx) {
    const b = ctx.body;
    if (!b.innerHTML) b.innerHTML = ERP.loadingHtml("Calcul des indicateurs…");
    const d = await ERP.db.call("dashboard_data");
    const fin = d.finance, ach = d.achats, st = d.stocks, pr = d.production, ve = d.ventes, ma = d.maintenance, qu = d.qualite;
    const locked = (label) => ({ label, locked: true });
    const months = (arr) => (arr || []).map((x) => F.month(x.mois));
    const s = d.series || {};

    const hello = new Date().getHours() < 18 ? "Bonjour" : "Bonsoir";
    b.innerHTML = `
      <p class="page-sub" style="margin:-8px 0 16px">${hello} ${ERP.esc((ERP.me.full_name || ERP.me.username).split(" ")[0])} — situation de l'année ${new Date().getFullYear()} au ${F.date(ERP.today())}.</p>
      ${ERP.kpiCards([
        (fin || ve) ? { label: "Chiffre d'affaires", value: F.compactMoney((fin || ve).chiffre_affaires), hint: "Factures clients émises depuis janvier", href: fin ? "#/finance" : "#/ventes" } : locked("Chiffre d'affaires"),
        st ? { label: "Valeur du stock", value: F.compactMoney(st.valeur_stock), hint: `${st.articles_sous_seuil} article(s) sous le seuil · ${st.articles_en_rupture} en rupture`, tone: st.articles_en_rupture ? "warning" : "info", href: "#/stocks" } : locked("Valeur du stock"),
        ve ? { label: "Commandes en cours", value: F.num(ve.commandes_en_attente), hint: `${ve.devis_ouverts} devis ouvert(s)`, href: "#/ventes/commandes" } : locked("Commandes en cours"),
        pr ? { label: "Production réalisée", value: F.compact(pr.quantite_produite) + "<small>u.</small>", hint: `Réalisation ${F.pct(pr.taux_realisation)} · rendement ${F.pct(pr.taux_rendement)}`, href: "#/production" } : locked("Production réalisée"),
        qu ? { label: "Taux de non-conformité", value: F.pct(qu.taux_non_conformite, 2), hint: `${qu.nc_ouvertes} NC ouverte(s)`, tone: qu.taux_non_conformite > 2 ? "danger" : qu.taux_non_conformite > 1 ? "warning" : "success", href: "#/qualite" } : locked("Taux de non-conformité"),
        ma ? { label: "Disponibilité machines", value: F.pct(ma.disponibilite, 1), hint: `${ma.machines_arretees} machine(s) arrêtée(s) · MTTR ${F.num(ma.mttr_heures, 1)} h`, tone: ma.machines_arretees ? "warning" : "success", href: "#/maintenance" } : locked("Disponibilité machines"),
        ach ? { label: "Dépenses d'approvisionnement", value: F.compactMoney(ach.depenses_achat), hint: `${ach.commandes_en_cours} commande(s) fournisseur en cours`, href: "#/achats" } : locked("Dépenses d'approvisionnement"),
      ])}
      <div class="grid grid-2">
        <div class="card"><div class="card-head"><h3>Chiffre d'affaires mensuel</h3><span class="hint">HT, 12 derniers mois</span></div><div class="card-body" id="c-ca"></div></div>
        <div class="card"><div class="card-head"><h3>Évolution de la valeur du stock</h3><span class="hint">Fin de mois</span></div><div class="card-body" id="c-stock"></div></div>
        <div class="card"><div class="card-head"><h3>Performance de production</h3><span class="hint">Quantités planifiées et produites</span></div><div class="card-body" id="c-prod"></div></div>
        <div class="card"><div class="card-head"><h3>Performance des fournisseurs</h3><span class="hint">Livraisons à l'heure</span></div><div class="card-body" id="c-sup"></div></div>
        <div class="card"><div class="card-head"><h3>Indicateurs qualité</h3><span class="hint">Taux de pièces refusées au contrôle</span></div><div class="card-body" id="c-qual"></div></div>
        <div class="card"><div class="card-head"><h3>Indicateurs de maintenance</h3><span class="hint">Pannes et préventifs réalisés</span></div><div class="card-body" id="c-maint"></div></div>
      </div>
      <div class="grid grid-2" style="margin-top:16px">
        <div class="card"><div class="card-head"><h3>À traiter aujourd'hui</h3></div><div class="card-body flush" id="todo"></div></div>
        <div class="card"><div class="card-head"><h3>Dernières opérations</h3><span class="hint">Mouvements de stock</span></div><div class="card-body flush" id="last-moves"></div></div>
      </div>`;

    const none = (id, t = "Accès restreint pour votre rôle") => { b.querySelector(id).innerHTML = ERP.emptyHtml(t, "lock"); };

    if (s.ca) ERP.chart.bar(b.querySelector("#c-ca"), { labels: months(s.ca), series: [{ name: "CA HT", values: s.ca.map((x) => x.valeur) }], format: (v) => F.money(v, 0) });
    else none("#c-ca");
    if (s.stock) ERP.chart.line(b.querySelector("#c-stock"), { labels: months(s.stock), series: [{ name: "Valeur du stock", values: s.stock.map((x) => x.valeur) }], format: (v) => F.money(v, 0) });
    else none("#c-stock");
    if (s.production) ERP.chart.bar(b.querySelector("#c-prod"), { labels: months(s.production), series: [
      { name: "Planifié", values: s.production.map((x) => x.planifie) },
      { name: "Produit", values: s.production.map((x) => x.produit) },
    ], format: (v) => F.num(v) + " u." });
    else none("#c-prod");
    if (ach) {
      const sup = (ach.fournisseurs || []).filter((x) => x.a_temps_pct !== null).slice(0, 8);
      ERP.chart.hbar(b.querySelector("#c-sup"), { labels: sup.map((x) => x.fournisseur), values: sup.map((x) => x.a_temps_pct), format: (v) => F.pct(v, 0), max: 100 });
    } else none("#c-sup");
    if (s.qualite) ERP.chart.line(b.querySelector("#c-qual"), { labels: months(s.qualite), series: [{ name: "Taux de refus", values: s.qualite.map((x) => x.taux_nc) }], format: (v) => F.pct(v, 2), axisFormat: (v) => F.num(v, 1) + " %" });
    else none("#c-qual");
    if (s.maintenance) ERP.chart.bar(b.querySelector("#c-maint"), { labels: months(s.maintenance), series: [
      { name: "Pannes", values: s.maintenance.map((x) => x.pannes) },
      { name: "Préventifs réalisés", values: s.maintenance.map((x) => x.preventif) },
    ], format: (v) => F.num(v), axisFormat: (v) => F.num(v) });
    else none("#c-maint");

    // ---- À traiter ----
    const todo = [
      ve && { n: ve.devis_ouverts, label: "Devis à relancer ou confirmer", href: "#/ventes/devis" },
      pr && { n: pr.of_planifies, label: "Ordres de fabrication à lancer", href: "#/production/ordres" },
      ach && { n: ach.demandes_a_traiter, label: "Demandes d'achat à traiter", href: "#/achats/demandes" },
      qu && { n: qu.controles_a_faire, label: "Contrôles qualité à réaliser", href: "#/qualite/inspections" },
      qu && { n: qu.capa_en_retard, label: "Actions correctives en retard", href: "#/qualite/capa", warn: true },
      ma && { n: ma.ordres_ouverts, label: "Ordres de maintenance ouverts", href: "#/maintenance/ordres" },
      ma && { n: ma.preventifs_en_retard, label: "Préventifs en retard", href: "#/maintenance/plans", warn: true },
      fin && { n: fin.factures_en_retard, label: "Factures clients en retard de paiement", href: "#/finance/clients", warn: true },
      st && { n: st.articles_sous_seuil + st.articles_en_rupture, label: "Articles sous le seuil ou en rupture", href: "#/stocks/alertes", warn: true },
      d.rh && { n: d.rh.conges_en_attente, label: "Demandes de congé à valider", href: "#/rh/conges" },
    ].filter(Boolean);
    b.querySelector("#todo").innerHTML = todo.length ? `<ul class="task-list">${todo.map((t) => `
      <li><a href="${t.href}">${ERP.esc(t.label)}</a><span class="badge ${t.n ? (t.warn ? "warning" : "info") : "success"} plain count">${F.num(t.n)}</span></li>`).join("")}</ul>`
      : ERP.emptyHtml("Rien à signaler");

    // ---- Derniers mouvements ----
    try {
      const moves = await ERP.db.all("stock_movements", { select: "movement_date, movement_type, quantity, notes, products(reference, designation), warehouses(code)", order: "id", asc: false, from: 0, to: 7 });
      const el = b.querySelector("#last-moves");
      el.innerHTML = "";
      el.appendChild(ERP.simpleTable([
        { key: "movement_date", label: "Date", type: "datetime" },
        ERP.COL.product(),
        { key: "movement_type", label: "Type", type: "enum", enum: "movementType" },
        { key: "quantity", label: "Qté", type: "qty" },
        { key: "warehouses.code", label: "Entrepôt" },
      ], moves, { empty: "Aucun mouvement" }));
    } catch { none("#last-moves"); }
  }

  ERP.registerModule({
    id: "dashboard", label: "Tableau de bord", icon: "dashboard", section: "pilotage",
    pages: [{ id: "general", label: "Tableau de bord", title: "Tableau de bord général", render }],
  });
})();
