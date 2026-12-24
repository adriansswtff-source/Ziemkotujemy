import { getStore } from "@netlify/blobs";
import { randomBytes, randomUUID, scryptSync, timingSafeEqual, createHmac } from "node:crypto";

const reply = (data, status = 200, headers = {}) => Response.json(data, {
  status, headers: { "Cache-Control": "no-store", ...headers }
});
const equal = (a, b) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
const MAX_SIZE = 100 * 1024 * 1024;
// Żądanie do funkcji może mieć najwyżej 6 MB, dlatego większe pliki przychodzą w częściach (ta sama wartość jest w public/app.js).
const PART_SIZE = 4 * 1024 * 1024;
const MAX_IMAGE = 3 * 1024 * 1024;
const validId = id => /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id || "");
const partKey = (id, part) => `${id}/${part}`;
const clean = (value, max) => String(value || "").replace(/[\x00-\x09\x0b-\x1f\x7f]/g, " ").trim().slice(0, max);
function imageType(data) {
  if (data.length < 12) return null;
  if (data.subarray(0, 3).toString("hex") === "ffd8ff") return "image/jpeg";
  if (data.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "image/png";
  if (data.toString("latin1", 0, 4) === "RIFF" && data.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  return null;
}
let secret = null;
// Klucz podpisujący sesje: z SESSION_SECRET albo wygenerowany raz i zapisany w prywatnym magazynie Blobs.
async function loadSecret() {
  if (secret) return;
  const configured = process.env.SESSION_SECRET;
  if (configured && configured.length >= 32) { secret = configured; return; }
  const config = getStore({ name: "zk-config", consistency: "strong" });
  let stored = await config.get("session-secret");
  if (!stored) {
    await config.set("session-secret", randomBytes(32).toString("hex"), { onlyIfNew: true });
    stored = await config.get("session-secret");
  }
  if (!stored) throw new Error("Brak klucza sesji.");
  secret = stored;
}
const sign = value => createHmac("sha256", secret).update(value).digest("base64url");
function session(name, secure) {
  const value = Buffer.from(JSON.stringify({ name, exp: Date.now() + 86400000 })).toString("base64url");
  return `zk_session=${value}.${sign(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400${secure ? "; Secure" : ""}`;
}
function current(req) {
  try {
    const cookie = (req.headers.get("cookie") || "").split(";").map(s => s.trim()).find(s => s.startsWith("zk_session="));
    const [value, mac] = cookie.slice(11).split(".");
    if (!equal(sign(value), mac)) return null;
    const data = JSON.parse(Buffer.from(value, "base64url").toString());
    return data.exp > Date.now() && typeof data.name === "string" ? data.name : null;
  } catch { return null; }
}
export default async function handler(req) {
  if (!process.env.ZIEMKOT_PASSWORD) {
    return reply({ error: "Administrator musi skonfigurować zmienne Netlify." }, 503);
  }
  const url = new URL(req.url);
  const action = url.searchParams.get("action");
  const secure = url.protocol === "https:";
  if (req.method === "POST") {
    const origin = req.headers.get("origin");
    if (origin && origin !== url.origin) return reply({ error: "Nieprawidłowe żądanie." }, 403);
  }
  try {
    await loadSecret();
    const name = current(req);
    const users = getStore({ name: "zk-users", consistency: "strong" });
    const records = getStore({ name: "zk-records", consistency: "strong" });
    const files = getStore({ name: "zk-files", consistency: "strong" });
    const images = getStore({ name: "zk-images", consistency: "strong" });
    if (action === "session" && req.method === "GET") return reply({ name });
    if (action === "logout" && req.method === "POST") {
      return reply({ ok: true }, 200, { "Set-Cookie": "zk_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0" + (secure ? "; Secure" : "") });
    }
    if ((action === "login" || action === "register") && req.method === "POST") {
      const body = await req.json();
      const username = String(body.name || "").trim();
      const password = String(body.password || "");
      if (!/^[a-zA-Z0-9_]{3,24}$/.test(username) || password.length < 8 || password.length > 128) {
        return reply({ error: "Nick: 3–24 litery, cyfry lub _. Hasło: 8–128 znaków." }, 400);
      }
      const key = username.toLowerCase();
      let actual = username;
      if (action === "register") {
        if (key === "ziemkot") return reply({ error: "Ten nick jest zarezerwowany." }, 409);
        const salt = randomBytes(16).toString("hex");
        const hash = scryptSync(password, salt, 64).toString("hex");
        const result = await users.setJSON(key, { name: username, salt, hash }, { onlyIfNew: true });
        if (!result.modified) return reply({ error: "Ten nick jest już zajęty." }, 409);
      } else if (key === "ziemkot") {
        if (!equal(password, process.env.ZIEMKOT_PASSWORD)) return reply({ error: "Nieprawidłowy nick lub hasło." }, 401);
        actual = "Ziemkot";
      } else {
        const user = await users.get(key, { type: "json" });
        if (!user || !equal(scryptSync(password, user.salt, 64).toString("hex"), user.hash)) {
          return reply({ error: "Nieprawidłowy nick lub hasło." }, 401);
        }
        actual = user.name;
      }
      return reply({ name: actual }, 200, { "Set-Cookie": session(actual, secure) });
    }
    if (!name) return reply({ error: "Zaloguj się, aby kontynuować." }, 401);
    if (action === "list" && req.method === "GET") {
      const { blobs } = await records.list();
      const list = (await Promise.all(blobs.map(b => records.get(b.key, { type: "json" })))).filter(Boolean);
      return reply({ files: list.sort((a, b) => b.created - a.created) });
    }
    if (action === "download" && req.method === "GET") {
      const id = url.searchParams.get("id");
      const record = validId(id) && await records.get(id, { type: "json" });
      if (!record) return reply({ error: "Nie znaleziono pliku." }, 404);
      const total = record.parts || 1;
      const part = Number(url.searchParams.get("part") ?? (total === 1 ? 0 : NaN));
      if (!Number.isInteger(part) || part < 0 || part >= total) return reply({ error: "Nieprawidłowa część pliku." }, 400);
      // Pliki dodane przed wprowadzeniem części są zapisane pod samym identyfikatorem.
      const data = await files.get(record.parts ? partKey(id, part) : id, { type: "arrayBuffer" });
      if (!data) return reply({ error: "Nie znaleziono pliku." }, 404);
      return new Response(data, { headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(record.name)}`,
        "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"
      } });
    }
    if (action === "image" && req.method === "GET") {
      const id = url.searchParams.get("id");
      const data = validId(id) && await images.get(id, { type: "arrayBuffer" });
      const type = data && imageType(Buffer.from(data));
      if (!type) return reply({ error: "Nie znaleziono zdjęcia." }, 404);
      return new Response(data, { headers: {
        "Content-Type": type, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff"
      } });
    }
    if (name !== "Ziemkot") return reply({ error: "Tylko Ziemkot może zarządzać plikami." }, 403);
    if ((action === "part" || action === "image") && req.method === "POST") {
      const id = url.searchParams.get("id");
      if (!validId(id) || await records.get(id)) return reply({ error: "Nieprawidłowy plik." }, 400);
      const data = Buffer.from(await req.arrayBuffer());
      if (action === "image") {
        if (data.length > MAX_IMAGE || !imageType(data)) return reply({ error: "Zdjęcie musi być w formacie JPG, PNG lub WebP." }, 400);
        await images.set(id, new Blob([data]));
        return reply({ ok: true }, 201);
      }
      const part = Number(url.searchParams.get("part") ?? NaN);
      if (!Number.isInteger(part) || part < 0 || part >= MAX_SIZE / PART_SIZE || !data.length || data.length > PART_SIZE) {
        return reply({ error: "Nieprawidłowa część pliku." }, 400);
      }
      await files.set(partKey(id, part), new Blob([data]));
      return reply({ ok: true }, 201);
    }
    // Dopiero ten krok pokazuje plik w bibliotece, więc przerwane wysyłanie nie zostawia uszkodzonej pozycji.
    if (action === "upload" && req.method === "POST") {
      const body = await req.json();
      const { id, size } = body;
      const filename = clean(String(body.name || "").replace(/[\\/\n]/g, "_"), 180);
      const title = clean(String(body.title || "").replace(/\n/g, " "), 100);
      const description = clean(body.description, 1000);
      if (!validId(id) || await records.get(id)) return reply({ error: "Nieprawidłowy plik." }, 400);
      if (!title) return reply({ error: "Podaj nazwę pliku." }, 400);
      if (!filename || !Number.isInteger(size) || size < 1 || size > MAX_SIZE) {
        return reply({ error: "Wybierz niepusty plik do 100 MB." }, 400);
      }
      const parts = Math.ceil(size / PART_SIZE);
      const stored = new Set((await files.list({ prefix: `${id}/` })).blobs.map(b => b.key));
      for (let part = 0; part < parts; part++) {
        if (!stored.has(partKey(id, part))) return reply({ error: "Plik nie został przesłany w całości. Spróbuj ponownie." }, 400);
      }
      const image = Boolean(await images.getMetadata(id));
      const record = { id, name: filename, title, description, image, size, parts, created: Date.now() };
      await records.setJSON(id, record);
      return reply({ file: record }, 201);
    }
    if (action === "delete" && req.method === "POST") {
      const { id } = await req.json();
      if (!validId(id)) return reply({ error: "Nieprawidłowy plik." }, 400);
      await records.delete(id);
      const { blobs } = await files.list({ prefix: `${id}/` });
      await Promise.all([files.delete(id), images.delete(id), ...blobs.map(b => files.delete(b.key))]);
      return reply({ ok: true });
    }
    return reply({ error: "Nieznana operacja." }, 404);
  } catch (error) {
    console.error("Ziemkot API:", error.message);
    return reply({ error: "Nie udało się wykonać operacji. Spróbuj ponownie." }, 500);
  }
}
