// ===== Formats d'affichage et libellés =====
(function () {
  const nf = (d) => new Intl.NumberFormat("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d });
  const cache = {};
  const nfc = (d) => (cache[d] = cache[d] || nf(d));

  const isNil = (v) => v === null || v === undefined || v === "" || Number.isNaN(v);

  ERP.fmt = {
    num(v, d = 0) { return isNil(v) ? "—" : nfc(d).format(Number(v)); },
    qty(v) {
      if (isNil(v)) return "—";
      const n = Number(v);
      return nfc(Number.isInteger(n) ? 0 : n * 10 % 1 === 0 ? 1 : 2).format(n);
    },
    money(v, d = 2) { return isNil(v) ? "—" : nfc(d).format(Number(v)) + " " + (APP_CONFIG.CURRENCY || "MAD"); },
    // Montants compacts pour les indicateurs : 1,2 M MAD, 845 k MAD
    compactMoney(v) {
      if (isNil(v)) return "—";
      const n = Number(v), a = Math.abs(n), c = APP_CONFIG.CURRENCY || "MAD";
      if (a >= 1e6) return nfc(2).format(n / 1e6) + " M " + c;
      if (a >= 1e4) return nfc(0).format(n / 1e3) + " k " + c;
      return nfc(0).format(n) + " " + c;
    },
    compact(v) {
      if (isNil(v)) return "—";
      const n = Number(v), a = Math.abs(n);
      if (a >= 1e6) return nfc(1).format(n / 1e6) + " M";
      if (a >= 1e4) return nfc(0).format(n / 1e3) + " k";
      return nfc(0).format(n);
    },
    pct(v, d = 1) { return isNil(v) ? "—" : nfc(d).format(Number(v)) + " %"; },
    date(v) {
      if (!v) return "—";
      const d = new Date(String(v).length === 10 ? v + "T00:00:00" : v);
      return d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });
    },
    datetime(v) {
      if (!v) return "—";
      return new Date(v).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
    },
    month(v) {
      if (!v) return "";
      const d = new Date(String(v).slice(0, 10) + "T00:00:00");
      return d.toLocaleDateString("fr-FR", { month: "short" }).replace(".", "") + " " + String(d.getFullYear()).slice(2);
    },
    ago(v) {
      if (!v) return "";
      const s = (Date.now() - new Date(v).getTime()) / 1000;
      if (s < 60) return "à l'instant";
      if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
      if (s < 86400) return `il y a ${Math.floor(s / 3600)} h`;
      if (s < 7 * 86400) return `il y a ${Math.floor(s / 86400)} j`;
      return ERP.fmt.date(v);
    },
    bool(v) { return v ? "Oui" : "Non"; },
  };

  // Dates locales au format AAAA-MM-JJ (pas toISOString, qui décale d'un jour selon le fuseau)
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  ERP.ymd = ymd;
  ERP.today = () => ymd(new Date());
  ERP.addDays = (date, n) => { const d = new Date(date + "T00:00:00"); d.setDate(d.getDate() + n); return ymd(d); };

  // --------------------------------------------------------------
  // Statuts : libellé + ton de couleur (badge)
  // --------------------------------------------------------------
  const S = (label, tone) => ({ label, tone });
  ERP.STATUS = {
    // génériques
    actif: S("Actif", "success"), inactif: S("Inactif", "neutral"), suspendu: S("Suspendu", "warning"), sorti: S("Sorti", "neutral"),
    brouillon: S("Brouillon", "neutral"), annule: S("Annulé", "neutral"), annulee: S("Annulée", "neutral"),
    valide: S("Validé", "success"), termine: S("Terminé", "success"), en_cours: S("En cours", "info"),
    // achats
    soumise: S("Soumise", "info"), approuvee: S("Approuvée", "success"), rejetee: S("Rejetée", "danger"), commandee: S("Commandée", "violet"),
    envoyee: S("Envoyée", "info"), partielle: S("Reçue partiellement", "warning"), recue: S("Reçue", "success"),
    // ventes
    devis: S("Devis", "neutral"), confirmee: S("Confirmée", "info"), en_production: S("En production", "violet"),
    prete: S("Prête à livrer", "warning"), livree: S("Livrée", "success"), facturee: S("Facturée", "success"), perdue: S("Perdue", "danger"),
    preparee: S("Préparée", "neutral"), expediee: S("Expédiée", "info"), retournee: S("Retournée", "danger"),
    client: S("Client", "success"), prospect: S("Prospect", "info"),
    // production
    planifie: S("Planifié", "neutral"), lance: S("Lancé", "info"), cloture: S("Clôturé", "success"), a_faire: S("À faire", "neutral"),
    // finance
    emise: S("Émise", "info"), partiellement_payee: S("Partiellement payée", "warning"), payee: S("Payée", "success"),
    // maintenance
    ouvert: S("Ouvert", "danger"), en_service: S("En service", "success"), en_panne: S("En panne", "danger"),
    en_maintenance: S("En maintenance", "warning"), hors_service: S("Hors service", "neutral"),
    // qualité
    conforme: S("Conforme", "success"), non_conforme: S("Non conforme", "danger"), partiel: S("Partiel", "warning"),
    ouverte: S("Ouverte", "danger"), en_analyse: S("En analyse", "warning"), en_traitement: S("En traitement", "info"), cloturee: S("Clôturée", "success"),
    mineure: S("Mineure", "info"), majeure: S("Majeure", "warning"), critique: S("Critique", "danger"),
    preventive: S("Préventive", "info"), corrective: S("Corrective", "warning"), amelioration: S("Amélioration", "violet"),
    realisee: S("Réalisée", "info"), verifiee: S("Vérifiée", "success"), en_revue: S("En revue", "warning"), obsolete: S("Obsolète", "neutral"),
    // RH
    demandee: S("Demandée", "info"), refusee: S("Refusée", "danger"), paye: S("Payé", "success"),
    planifiee: S("Planifiée", "neutral"), inscrit: S("Inscrit", "neutral"), present: S("Présent", "success"), absent: S("Absent", "danger"), certifie: S("Certifié", "success"),
    // stock
    ok: S("Disponible", "success"), sous_seuil: S("Sous le seuil", "warning"), rupture: S("Rupture", "danger"),
  };

  ERP.badge = function (status, labelOverride) {
    if (status === null || status === undefined) return "—";
    const s = ERP.STATUS[status] || { label: status, tone: "neutral" };
    return `<span class="badge ${s.tone}">${ERP.esc(labelOverride || s.label)}</span>`;
  };

  // --------------------------------------------------------------
  // Listes de valeurs (énumérations de la base)
  // --------------------------------------------------------------
  const opts = (o) => Object.entries(o).map(([value, label]) => ({ value, label }));
  ERP.ENUMS = {
    productType: opts({ matiere_premiere: "Matière première", composant: "Composant acheté", semi_fini: "Semi-fini", produit_fini: "Produit fini", piece_rechange: "Pièce de rechange" }),
    warehouseType: opts({ matieres: "Matières et composants", production: "Bord de ligne", produits_finis: "Produits finis", quarantaine: "Quarantaine", pieces_rechange: "Pièces de rechange" }),
    movementType: opts({ entree: "Entrée", sortie: "Sortie", reception: "Réception", livraison: "Livraison", consommation: "Consommation", production: "Production", transfert_entree: "Transfert (entrée)", transfert_sortie: "Transfert (sortie)", ajustement: "Ajustement", rebut: "Rebut", maintenance: "Maintenance" }),
    customerStatus: opts({ client: "Client", prospect: "Prospect", inactif: "Inactif" }),
    prStatus: opts({ brouillon: "Brouillon", soumise: "Soumise", approuvee: "Approuvée", rejetee: "Rejetée", commandee: "Commandée", annulee: "Annulée" }),
    prSource: opts({ manuel: "Manuelle", mrp: "Calcul MRP", seuil: "Seuil de stock", maintenance: "Maintenance" }),
    poStatus: opts({ brouillon: "Brouillon", envoyee: "Envoyée", partielle: "Reçue partiellement", recue: "Reçue", annulee: "Annulée" }),
    soStatus: opts({ devis: "Devis", confirmee: "Confirmée", en_production: "En production", prete: "Prête", livree: "Livrée", facturee: "Facturée", perdue: "Perdue", annulee: "Annulée" }),
    ofStatus: opts({ planifie: "Planifié", lance: "Lancé", en_cours: "En cours", termine: "Terminé", cloture: "Clôturé", annule: "Annulé" }),
    invoiceStatus: opts({ brouillon: "Brouillon", emise: "Émise", partiellement_payee: "Partiellement payée", payee: "Payée", annulee: "Annulée" }),
    paymentMethod: opts({ virement: "Virement", cheque: "Chèque", especes: "Espèces", carte: "Carte", effet: "Effet de commerce" }),
    expenseCategory: opts({ energie: "Énergie", loyer: "Loyer", transport: "Transport", sous_traitance: "Sous-traitance", fournitures: "Fournitures", informatique: "Informatique", assurance: "Assurance", taxes: "Taxes", salaires: "Salaires", maintenance: "Maintenance", autre: "Autre" }),
    machineStatus: opts({ en_service: "En service", en_panne: "En panne", en_maintenance: "En maintenance", hors_service: "Hors service" }),
    criticality: opts({ A: "A — critique", B: "B — importante", C: "C — secondaire" }),
    moType: opts({ preventive: "Préventive", corrective: "Corrective", amelioration: "Amélioration" }),
    moPriority: opts({ basse: "Basse", normale: "Normale", haute: "Haute", urgente: "Urgente" }),
    moStatus: opts({ ouvert: "Ouvert", planifie: "Planifié", en_cours: "En cours", termine: "Terminé", annule: "Annulé" }),
    inspType: opts({ reception: "Réception", production: "En production", final: "Final" }),
    inspStatus: opts({ a_faire: "À faire", en_cours: "En cours", conforme: "Conforme", non_conforme: "Non conforme", partiel: "Partiel" }),
    ncSource: opts({ reception: "Réception", production: "Production", final: "Contrôle final", client: "Réclamation client", interne: "Interne", audit: "Audit" }),
    severity: opts({ mineure: "Mineure", majeure: "Majeure", critique: "Critique" }),
    disposition: opts({ rebut: "Rebut", retouche: "Retouche", retour_fournisseur: "Retour fournisseur", derogation: "Dérogation", tri: "Tri" }),
    ncStatus: opts({ ouverte: "Ouverte", en_analyse: "En analyse", en_traitement: "En traitement", cloturee: "Clôturée" }),
    capaType: opts({ curative: "Curative", corrective: "Corrective", preventive: "Préventive" }),
    capaStatus: opts({ a_faire: "À faire", en_cours: "En cours", realisee: "Réalisée", verifiee: "Vérifiée", annulee: "Annulée" }),
    effectiveness: opts({ efficace: "Efficace", partielle: "Partielle", inefficace: "Inefficace" }),
    docType: opts({ manuel: "Manuel", procedure: "Procédure", instruction: "Instruction", formulaire: "Formulaire", enregistrement: "Enregistrement", plan_controle: "Plan de contrôle" }),
    docStatus: opts({ brouillon: "Brouillon", en_revue: "En revue", valide: "Validé", obsolete: "Obsolète" }),
    empStatus: opts({ actif: "Actif", suspendu: "Suspendu", sorti: "Sorti" }),
    contractType: opts({ CDI: "CDI", CDD: "CDD", interim: "Intérim", stage: "Stage", alternance: "Alternance", anapec: "Contrat ANAPEC" }),
    contractStatus: opts({ actif: "Actif", termine: "Terminé", suspendu: "Suspendu" }),
    leaveType: opts({ conge_paye: "Congé payé", rtt: "Récupération", maladie: "Maladie", maternite: "Maternité", paternite: "Paternité", sans_solde: "Sans solde", absence_injustifiee: "Absence injustifiée", formation: "Formation" }),
    leaveStatus: opts({ demandee: "Demandée", approuvee: "Approuvée", refusee: "Refusée", annulee: "Annulée" }),
    payrollStatus: opts({ brouillon: "Brouillon", valide: "Validé", paye: "Payé" }),
    trainingCategory: opts({ securite: "Sécurité", qualite: "Qualité", technique: "Technique", management: "Management", informatique: "Informatique", langues: "Langues", autre: "Autre" }),
    trainingStatus: opts({ planifiee: "Planifiée", en_cours: "En cours", realisee: "Réalisée", annulee: "Annulée" }),
    participantStatus: opts({ inscrit: "Inscrit", present: "Présent", absent: "Absent", certifie: "Certifié" }),
    interactionType: opts({ appel: "Appel", email: "E-mail", visite: "Visite", reunion: "Réunion", reclamation: "Réclamation", enquete: "Enquête satisfaction" }),
    deliveryStatus: opts({ preparee: "Préparée", expediee: "Expédiée", livree: "Livrée", retournee: "Retournée" }),
    inventoryStatus: opts({ brouillon: "Brouillon", valide: "Validé", annule: "Annulé" }),
    opStatus: opts({ a_faire: "À faire", en_cours: "En cours", termine: "Terminé" }),
  };

  ERP.enumLabel = function (enumName, value) {
    const o = (ERP.ENUMS[enumName] || []).find((x) => x.value === value);
    return o ? o.label : value ?? "—";
  };

  ERP.esc = function (v) {
    if (v === null || v === undefined) return "";
    return String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  };
})();
