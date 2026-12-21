// ===== Démarrage de l'application =====
(async function () {
  try {
    const me = await ERP.auth.init();
    if (!me) return;
    ERP.shell.build();
    ERP.router.start();
  } catch (e) {
    document.getElementById("content").innerHTML =
      `<div class="callout danger" style="max-width:640px;margin:40px auto">
        <strong>Impossible de démarrer l'ERP.</strong><br>${ERP.esc(ERP.errorMessage(e))}
        <div style="margin-top:10px"><a class="btn btn-sm" href="index.html">Retour à la connexion</a></div></div>`;
    console.error(e);
  }
})();
