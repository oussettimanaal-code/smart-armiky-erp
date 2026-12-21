// ===== Edge Function : admin-users =====
// Création d'un compte utilisateur par un ADMINISTRATEUR depuis l'ERP.
//   1. Vérifie le jeton de l'appelant et son rôle "admin" dans profiles
//   2. Crée l'utilisateur Supabase Auth (clé service_role, côté serveur uniquement)
//   3. Crée sa ligne dans profiles (nom d'utilisateur + rôle)
// Déploiement : supabase functions deploy admin-users
// (vérification JWT activée : seul un utilisateur connecté peut l'appeler)

import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*", // en production : l'URL du site
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const ROLES = ["admin", "resp_finance", "resp_rh", "resp_achats", "resp_magasin",
  "resp_production", "resp_maintenance", "resp_qualite", "commercial"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Méthode non autorisée" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  // 1. Qui appelle ?
  const authHeader = req.headers.get("Authorization") ?? "";
  const caller = createClient(url, anonKey, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false } });
  const { data: who } = await caller.auth.getUser();
  if (!who?.user) return json({ error: "Non connecté" }, 401);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  const { data: me } = await admin.from("profiles").select("role, active").eq("id", who.user.id).maybeSingle();
  if (!me || me.role !== "admin" || !me.active) return json({ error: "Accès réservé aux administrateurs" }, 403);

  let body: Record<string, string>;
  try { body = await req.json(); } catch { return json({ error: "Requête invalide" }, 400); }

  if (body.action !== "create") return json({ error: "Action inconnue" }, 400);

  // 2. Contrôles
  const username = (body.username ?? "").trim().toLowerCase();
  const email = (body.email ?? "").trim().toLowerCase();
  const role = body.role ?? "";
  if (!/^[a-z0-9._-]{3,}$/.test(username)) return json({ error: "Nom d'utilisateur invalide" }, 400);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: "E-mail invalide" }, 400);
  if (!ROLES.includes(role)) return json({ error: "Rôle invalide" }, 400);
  if ((body.password ?? "").length < 8) return json({ error: "Mot de passe trop court (8 caractères minimum)" }, 400);

  const { data: exists } = await admin.from("profiles").select("id").eq("username", username).maybeSingle();
  if (exists) return json({ error: "Ce nom d'utilisateur existe déjà" }, 409);

  // 3. Création du compte puis du profil (annulation si le profil échoue)
  const { data: created, error: e1 } = await admin.auth.admin.createUser({ email, password: body.password, email_confirm: true });
  if (e1 || !created.user) return json({ error: e1?.message ?? "Création impossible" }, 400);

  const { error: e2 } = await admin.from("profiles").insert({
    id: created.user.id, username, email, full_name: body.full_name ?? null, role, active: true,
  });
  if (e2) {
    await admin.auth.admin.deleteUser(created.user.id);
    return json({ error: e2.message }, 400);
  }
  return json({ ok: true, id: created.user.id });
});
