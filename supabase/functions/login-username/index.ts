// ===== Edge Function : login-username =====
// Rôle : permettre la connexion par NOM D'UTILISATEUR.
//   1. Retrouve l'e-mail lié au nom d'utilisateur dans la table "profiles"
//   2. Connecte l'utilisateur avec Supabase Auth (e-mail + mot de passe)
//   3. Renvoie la session au navigateur
// Action "reset" : envoie l'e-mail "mot de passe oublié".
//
// Déploiement : supabase functions deploy login-username --no-verify-jwt
// (--no-verify-jwt : l'utilisateur n'est pas encore connecté quand il l'appelle)

import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*", // en production : mettre l'URL du site
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Méthode non autorisée" }, 405);

  // Variables fournies automatiquement par Supabase
  const url = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  let body: { username?: string; password?: string; action?: string; redirectTo?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Requête invalide" }, 400);
  }

  const username = (body.username ?? "").trim().toLowerCase();
  if (!username) return json({ error: "Nom d'utilisateur manquant" }, 400);

  // Client admin (clé service_role, uniquement côté serveur)
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

  const { data: profil } = await admin
    .from("profiles")
    .select("email, active")
    .eq("username", username)
    .maybeSingle();

  // --- Mot de passe oublié ---
  if (body.action === "reset") {
    if (profil?.email && profil.active) {
      const client = createClient(url, anonKey, { auth: { persistSession: false } });
      await client.auth.resetPasswordForEmail(profil.email, { redirectTo: body.redirectTo });
    }
    // Toujours la même réponse : on ne dit pas si le compte existe
    return json({ ok: true });
  }

  // --- Connexion ---
  const password = body.password ?? "";
  if (!profil?.email || !profil.active || !password) {
    return json({ error: "Identifiants invalides" }, 401);
  }

  const client = createClient(url, anonKey, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signInWithPassword({
    email: profil.email,
    password,
  });

  if (error || !data.session) return json({ error: "Identifiants invalides" }, 401);

  return json({
    session: {
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
    },
  });
});
