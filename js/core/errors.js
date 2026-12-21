// ===== Gestion centralisée des erreurs =====
// Traduit les erreurs PostgreSQL / PostgREST / réseau en messages clairs,
// affiche une notification et garde le détail technique dans la console.
(function () {
  const FIELD_HINTS = {
    reference: "référence", code: "code", number: "numéro", matricule: "matricule",
    username: "nom d'utilisateur", email: "e-mail", name: "nom",
  };

  ERP.errorMessage = function (err) {
    if (!err) return "Erreur inconnue";
    if (typeof err === "string") return err;
    const code = err.code || "";
    const msg = err.message || String(err);

    if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) {
      return "Connexion au serveur impossible. Vérifiez votre connexion internet.";
    }
    if (/JWT expired|invalid JWT|refresh token/i.test(msg)) {
      return "Votre session a expiré. Reconnectez-vous.";
    }
    if (code === "42501" || /row-level security|permission denied/i.test(msg)) {
      return msg.startsWith("Accès refusé") ? msg
        : "Accès refusé : votre rôle ne permet pas cette opération.";
    }
    if (code === "23505") {
      const m = /Key \((\w+)\)/.exec(err.details || "");
      const field = m ? FIELD_HINTS[m[1]] || m[1] : "une valeur";
      return `Doublon : ${field} existe déjà.`;
    }
    if (code === "23503") {
      return /delete|update/i.test(msg)
        ? "Suppression impossible : cet enregistrement est utilisé ailleurs (commandes, mouvements…)."
        : "Référence invalide : l'élément lié n'existe pas.";
    }
    if (code === "23502") {
      const m = /column "(\w+)"/.exec(msg);
      return `Champ obligatoire manquant${m ? " : " + m[1] : ""}.`;
    }
    if (code === "23514") {
      // Messages métier levés par les triggers : on les garde tels quels
      if (!/violates check constraint/.test(msg)) return msg;
      return "Valeur refusée par une règle de contrôle (quantité, date ou statut invalide).";
    }
    if (code === "22P02" || code === "22007") return "Format de valeur invalide.";
    if (code === "P0001" || code === "") return msg;          // RAISE EXCEPTION métier
    if (code === "PGRST116") return "Enregistrement introuvable.";
    if (code === "PGRST202") return "Fonction serveur introuvable : avez-vous exécuté toutes les migrations SQL ?";
    if (code === "42P01") return "Table introuvable : avez-vous exécuté toutes les migrations SQL ?";
    return msg;
  };

  // Affiche l'erreur et la journalise. Renvoie le message.
  ERP.handleError = function (err, context) {
    const message = ERP.errorMessage(err);
    console.error("[ERP]" + (context ? " " + context : ""), err);
    if (ERP.toast) ERP.toast(message, "error", context || "Erreur");
    return message;
  };

  // Filet de sécurité : erreurs non interceptées
  window.addEventListener("unhandledrejection", (e) => {
    ERP.handleError(e.reason, "Erreur inattendue");
  });
})();
