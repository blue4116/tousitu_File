const SUPABASE_URL = "https://tctkhemzqvfvxlgmppqe.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_did2Q9iMxhcVNvYN_hXrFw_Ks_kaT4J";
const APP_ORIGIN = "https://blue4116.github.io";

const corsHeaders = {
  "Access-Control-Allow-Origin": APP_ORIGIN,
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Max-Age": "86400",
  "Vary": "Origin"
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" }
  });
}

function parseGlucoseMemo(value) {
  try { return JSON.parse(value || "{}"); } catch { return { note: value || "" }; }
}

function fromDb(table, row) {
  if (table === "glucose_records") {
    const memo = parseGlucoseMemo(row.memo);
    return {
      id: row.id, user_id: row.user_id, measured_at: row.recorded_at,
      glucose_mg_dl: row.glucose_value, timing: memo.timing || "",
      related_meal: memo.related_meal || "", note: memo.note || "",
      created_at: row.created_at
    };
  }
  if (table === "body_records") {
    const memo = parseGlucoseMemo(row.memo);
    return {
      id: row.id, user_id: row.user_id, measured_at: row.recorded_at,
      height_cm: memo.height_cm ?? null, weight_kg: row.weight,
      body_fat_pct: row.body_fat, muscle_kg: row.muscle_mass,
      water_pct: memo.water_pct ?? null, visceral_fat_level: memo.visceral_fat_level ?? null,
      note: memo.note || "", created_at: row.created_at
    };
  }
  return { ...row, is_ai_estimate: Boolean(row.is_ai_estimate) };
}

function toDb(table, payload, id, userId) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  if (table === "meals") {
    return {
      sql: `INSERT INTO meals
        (id, user_id, eaten_at, meal_type, description, seasoning_note, photo_path,
         dish_name, calories_kcal, carbs_g, protein_g, fat_g, fiber_g, estimate_notes, is_ai_estimate)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      values: [id, userId, payload.eaten_at, payload.meal_type, payload.description || null,
        payload.seasoning_note || null, payload.photo_path || null, payload.dish_name || null,
        Number(payload.calories_kcal) || 0, Number(payload.carbs_g) || 0,
        Number(payload.protein_g) || 0, Number(payload.fat_g) || 0,
        Number(payload.fiber_g) || 0, payload.estimate_notes || null, payload.is_ai_estimate ? 1 : 0]
    };
  }
  if (table === "glucose_records") {
    const memo = JSON.stringify({
      timing: String(payload.timing || ""), related_meal: String(payload.related_meal || ""),
      note: String(payload.note || "")
    });
    return {
      sql: "INSERT INTO glucose_records (id, user_id, recorded_at, glucose_value, memo) VALUES (?, ?, ?, ?, ?)",
      values: [id, userId, payload.measured_at, Number(payload.glucose_mg_dl), memo]
    };
  }
  if (table === "body_records") {
    const height = Number(payload.height_cm) || 0;
    const weight = Number(payload.weight_kg);
    const bmi = height > 0 && weight > 0 ? weight / ((height / 100) ** 2) : null;
    const memo = JSON.stringify({
      height_cm: payload.height_cm ?? null, water_pct: payload.water_pct ?? null,
      visceral_fat_level: payload.visceral_fat_level ?? null, note: String(payload.note || "")
    });
    return {
      sql: `INSERT INTO body_records
        (id, user_id, recorded_at, weight, body_fat, muscle_mass, bmi, memo)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      values: [id, userId, payload.measured_at, weight,
        payload.body_fat_pct === "" ? null : (Number(payload.body_fat_pct) || null),
        payload.muscle_kg === "" ? null : (Number(payload.muscle_kg) || null), bmi, memo]
    };
  }
  return null;
}

async function verifySupabaseToken(request) {
  const authorization = request.headers.get("Authorization") || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${match[1]}` }
  });
  if (!response.ok) return null;
  const user = await response.json();
  return user && typeof user.id === "string" ? { id: user.id, email: user.email || null } : null;
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    if (origin && origin !== APP_ORIGIN) return json({ error: "Origin not allowed" }, 403);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });

    const url = new URL(request.url);
    if (url.pathname === "/health" && request.method === "GET") {
      try {
        const result = await env.DB.prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"
        ).all();
        return json({ status: "ok", database: "connected", tables: result.results.map(row => row.name) });
      } catch {
        return json({ status: "error", message: "Database connection failed" }, 500);
      }
    }

    if (!url.pathname.startsWith("/api/")) return json({ error: "Not Found" }, 404);
    let user;
    try { user = await verifySupabaseToken(request); }
    catch { return json({ error: "Authentication service unavailable" }, 503); }
    if (!user) return json({ error: "ログインの有効期限が切れています。再ログインしてください。" }, 401);

    const parts = url.pathname.slice("/api/".length).split("/").filter(Boolean);
    const table = parts[0];
    if (!["meals", "glucose_records", "body_records"].includes(table)) return json({ error: "Not Found" }, 404);

    try {
      if (parts.length === 1 && request.method === "GET") {
        const result = await env.DB.prepare(
          `SELECT * FROM ${table} WHERE user_id = ? ORDER BY created_at DESC LIMIT 300`
        ).bind(user.id).all();
        return json(result.results.map(row => fromDb(table, row)));
      }
      if (parts.length === 1 && request.method === "POST") {
        const rawBody = await request.text();
        if (rawBody.length > 100_000) return json({ error: "記録が大きすぎます。" }, 413);
        let payload;
        try { payload = JSON.parse(rawBody); } catch { return json({ error: "JSONの形式が正しくありません。" }, 400); }
        const statement = toDb(table, payload, crypto.randomUUID(), user.id);
        if (!statement || !payload.measured_at && table !== "meals" || table === "meals" && (!payload.eaten_at || !payload.meal_type)) {
          return json({ error: "入力内容を確認してください。" }, 400);
        }
        if (table === "glucose_records" && !(Number(payload.glucose_mg_dl) > 0)) return json({ error: "血糖値を確認してください。" }, 400);
        if (table === "body_records" && !(Number(payload.weight_kg) > 0)) return json({ error: "体重を確認してください。" }, 400);
        await env.DB.prepare(statement.sql).bind(...statement.values).run();
        return json({ ok: true }, 201);
      }
      if (parts.length === 2 && request.method === "DELETE") {
        const result = await env.DB.prepare(`DELETE FROM ${table} WHERE id = ? AND user_id = ?`)
          .bind(decodeURIComponent(parts[1]), user.id).run();
        if (!result.meta.changes) return json({ error: "記録が見つかりません。" }, 404);
        return json({ ok: true });
      }
      return json({ error: "Method not allowed" }, 405);
    } catch {
      return json({ error: "記録を処理できませんでした。設定と入力内容を確認してください。" }, 500);
    }
  }
};
