// Lectura de documentos con IA (Gemini) para el Sistema Interno, directo desde Supabase
// (sin pasar por Apps Script). Mismo contrato que el proxy anterior:
//   POST ?op=models            body {sessionToken}
//   POST ?op=generate&model=M  body {sessionToken, request:<cuerpo de generateContent>}
// Respuesta: {_proxy:{ok,status}, data:<respuesta de Google>}
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const GAS_URL = Deno.env.get("INTERNO_GAS_URL") ||
  "https://script.google.com/macros/s/AKfycbxbh1cLzulwNeFHJj2c6_k6Yk4PyHhzTlFlcfW7M0SMz4NrAxKUagOweQobl4AJTcmQ/exec";
const ALLOWED_ORIGINS = new Set(["https://santiof3101-glitch.github.io", "http://127.0.0.1:8787", "http://localhost:8787"]);
const validTokens = new Map<string, number>(); // token -> válido hasta (ms); evita volver a confirmar en cada lectura

type Json = Record<string, any>;
function headers(origin: string) {
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.has(origin) ? origin : "https://santiof3101-glitch.github.io",
    "Access-Control-Allow-Headers": "content-type, authorization, apikey, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    Vary: "Origin",
  };
}
const out = (ok: boolean, status: number, data: unknown) => ({ _proxy: { ok, status }, data });

async function sesionValida(token: string): Promise<boolean> {
  if (!token) return false;
  const cached = validTokens.get(token);
  if (cached && cached > Date.now()) return true;
  const { data: u } = await db.from("interno_usuarios").select("is_active,session_expires_at").eq("session_token", token).maybeSingle();
  let ok = !!(u && u.is_active && u.session_expires_at && new Date(u.session_expires_at).getTime() > Date.now());
  if (!ok) {
    // Sesión abierta antes de que existiera la copia en Supabase: se confirma con el Sistema Interno.
    try {
      const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), 20000);
      const resp = await fetch(GAS_URL, { method: "POST", redirect: "follow", signal: ctrl.signal,
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action: "getFirmaSPByPlaca", sessionToken: token, placa: "" }) });
      clearTimeout(timer);
      const r = JSON.parse(await resp.text());
      ok = !!(r && r.code !== "AUTH_REQUIRED" && !/sesi[oó]n/i.test(String(r.message || "")));
    } catch (_) { ok = false; }
  }
  if (ok) validTokens.set(token, Date.now() + 10 * 60 * 1000);
  return ok;
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin") || "";
  if (req.method === "OPTIONS") return new Response("ok", { headers: headers(origin) });
  const url = new URL(req.url);
  let result: Json;
  try {
    const env = JSON.parse((await req.text()) || "{}");
    if (!(await sesionValida(String(env.sessionToken || "")))) {
      result = out(false, 401, { error: { message: "Sesión no válida. Vuelve a iniciar sesión." } });
    } else {
      const key = Deno.env.get("GEMINI_API_KEY");
      const op = String(url.searchParams.get("op") || env.op || "models");
      if (!key) {
        result = out(false, 500, { error: { code: 500, status: "CONFIG_ERROR", message: "GEMINI_API_KEY no configurada." } });
      } else if (op === "models") {
        const resp = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", { headers: { "x-goog-api-key": key } });
        const text = await resp.text(); let data: unknown; try { data = JSON.parse(text); } catch { data = { raw: text }; }
        result = out(resp.ok, resp.status, data);
      } else if (op === "generate") {
        const model = String(url.searchParams.get("model") || env.model || "").replace(/[^A-Za-z0-9._\-]/g, "");
        if (!model) result = out(false, 400, { error: { code: 400, status: "BAD_REQUEST", message: "Falta parámetro model" } });
        else {
          const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), 110000);
          try {
            const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
              method: "POST", signal: ctrl.signal,
              headers: { "Content-Type": "application/json", "x-goog-api-key": key },
              body: JSON.stringify(env.request || {}),
            });
            const text = await resp.text(); let data: unknown; try { data = JSON.parse(text); } catch { data = { raw: text }; }
            result = out(resp.ok, resp.status, data);
          } finally { clearTimeout(timer); }
        }
      } else {
        result = out(false, 400, { error: { code: 400, status: "BAD_REQUEST", message: "op inválida: " + op } });
      }
    }
  } catch (e) {
    result = out(false, 0, { error: { code: 0, status: "FETCH_ERROR", message: String((e as Error).message || e) } });
  }
  return new Response(JSON.stringify(result), { status: 200, headers: headers(origin) });
});
