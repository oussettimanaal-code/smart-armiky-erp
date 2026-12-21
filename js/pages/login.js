// ===== Page de connexion =====
// Connexion par NOM D'UTILISATEUR : l'Edge Function "login-username" retrouve
// l'e-mail lié au nom d'utilisateur, connecte l'utilisateur côté serveur et
// renvoie la session (la clé service_role ne quitte jamais le serveur).
(function () {
  const form = document.getElementById("login-form");
  const alertBox = document.getElementById("alert");
  const submitBtn = document.getElementById("submit");
  const rememberBox = document.getElementById("remember");
  const APP_URL = "app.html";

  rememberBox.checked = ERP.getRemember();

  function show(box, text, type = "error") {
    box.textContent = text;
    box.className = "login-alert" + (type === "success" ? " success" : "");
    box.hidden = false;
  }

  if (new URLSearchParams(location.search).get("inactive")) {
    show(alertBox, "Votre compte est désactivé. Contactez l'administrateur.");
  }

  // Lien « mot de passe oublié » reçu par e-mail : Supabase ouvre une session de récupération
  ERP.sb.auth.onAuthStateChange((event) => {
    if (event === "PASSWORD_RECOVERY") {
      form.hidden = true;
      document.getElementById("reset-form").hidden = false;
    }
  });

  // Déjà connecté ? Direction l'application
  (async () => {
    if (/type=recovery/.test(location.hash)) return;
    const { data } = await ERP.sb.auth.getSession();
    if (data.session) location.replace(APP_URL);
  })();

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    alertBox.hidden = true;
    const username = document.getElementById("username").value.trim().toLowerCase();
    const password = document.getElementById("password").value;
    const remember = rememberBox.checked;
    if (!username || !password) return show(alertBox, "Renseignez votre nom d'utilisateur et votre mot de passe.");

    submitBtn.disabled = true;
    submitBtn.textContent = "Connexion…";
    try {
      const { data, error } = await ERP.sb.functions.invoke("login-username", { body: { username, password } });
      if (error || !data?.session) return show(alertBox, "Nom d'utilisateur ou mot de passe incorrect.");

      // Session enregistrée dans le bon stockage selon « Rester connecté »
      ERP.setRemember(remember);
      const client = ERP.createClient(remember);
      const { error: setErr } = await client.auth.setSession({
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
      });
      if (setErr) throw setErr;
      location.replace(APP_URL);
    } catch (err) {
      console.error(err);
      show(alertBox, "Connexion impossible pour le moment. Vérifiez votre connexion et réessayez.");
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "Se connecter";
    }
  });

  document.getElementById("forgot").addEventListener("click", async (e) => {
    e.preventDefault();
    alertBox.hidden = true;
    const username = document.getElementById("username").value.trim().toLowerCase();
    if (!username) return show(alertBox, "Saisissez d'abord votre nom d'utilisateur.");
    await ERP.sb.functions.invoke("login-username", {
      body: { username, action: "reset", redirectTo: location.origin + location.pathname },
    });
    // Même message dans tous les cas : on ne révèle pas si le compte existe
    show(alertBox, "Si ce compte existe, un e-mail de réinitialisation a été envoyé.", "success");
  });

  document.getElementById("reset-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const box = document.getElementById("reset-alert");
    const p1 = document.getElementById("np1").value, p2 = document.getElementById("np2").value;
    if (p1.length < 8) return show(box, "8 caractères minimum.");
    if (p1 !== p2) return show(box, "Les deux mots de passe sont différents.");
    const { error } = await ERP.sb.auth.updateUser({ password: p1 });
    if (error) return show(box, error.message);
    show(box, "Mot de passe mis à jour. Redirection…", "success");
    setTimeout(() => location.replace(APP_URL), 1200);
  });
})();
