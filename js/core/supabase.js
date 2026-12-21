// ===== Client Supabase partagé + espace de noms global ERP =====
// « Rester connecté » :
//   coché     → session dans localStorage (reste après fermeture du navigateur)
//   non coché → session dans sessionStorage (effacée à la fermeture de l'onglet)
window.ERP = window.ERP || {};

(function () {
  const REMEMBER_KEY = "sa_remember";

  function storageFor(remember) {
    return remember ? window.localStorage : window.sessionStorage;
  }

  ERP.getRemember = () => localStorage.getItem(REMEMBER_KEY) === "1";
  ERP.setRemember = (remember) => {
    if (remember) localStorage.setItem(REMEMBER_KEY, "1");
    else localStorage.removeItem(REMEMBER_KEY);
  };

  ERP.createClient = function (remember) {
    return window.supabase.createClient(APP_CONFIG.SUPABASE_URL, APP_CONFIG.SUPABASE_ANON_KEY, {
      auth: { storage: storageFor(remember), persistSession: true, autoRefreshToken: true },
    });
  };

  // Client par défaut, selon le dernier choix de l'utilisateur
  ERP.sb = ERP.createClient(ERP.getRemember());
})();
