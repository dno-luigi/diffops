// DiffOps Worker — the mechanical engine, server-side.
// Front-ends (Pages) make API calls; the reductions live here.
// No LLM anywhere in this file: mechanical reduction only.
//
// Endpoints
//   GET  /                  -> the demo face (thin client; calls the API)
//   POST /api/snapshot      { data: base64 | text } -> DSP snapshot:
//                             { bytes, sha256, peaks[920], duration }
//   POST /api/audify        { data } -> audio/wav (the data, played straight)
//   POST /api/nulltest      { a, b } -> { null, diffCount, total,
//                             firstDiff, maxResidue }   (exact null only)
//   POST /api/nulltest/wav  { a, b } -> audio/wav of the difference signal
//
// D3: verdicts are byte-exact. Silence, or the difference itself.

import { FACE } from "./face";

const SR = 22050;
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, GET, OPTIONS",
  "access-control-allow-headers": "content-type",
};


function decode(input: any): Uint8Array {
  if (input == null) return new Uint8Array(0);
  if (typeof input.text === "string") return new TextEncoder().encode(input.text);
  if (typeof input.base64 === "string") {
    const bin = atob(input.base64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  if (typeof input === "string") return new TextEncoder().encode(input);
  return new Uint8Array(0);
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// bytes -> centered float samples (audification)
function toSamples(bytes: Uint8Array): Float32Array {
  const s = new Float32Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) s[i] = (bytes[i] - 128) / 128;
  return s;
}

function peaks(samples: Float32Array, buckets = 920): number[] {
  const out: number[] = [];
  const step = Math.max(1, Math.floor(samples.length / buckets));
  for (let x = 0; x < buckets; x++) {
    let mx = 0;
    const off = x * step;
    for (let i = 0; i < step && off + i < samples.length; i++) {
      const v = Math.abs(samples[off + i]);
      if (v > mx) mx = v;
    }
    out.push(Math.round(mx * 1000) / 1000);
  }
  return out;
}

function wav(samples: Float32Array, seconds = 2): ArrayBuffer {
  const target = Math.floor(SR * seconds);
  const buf = new ArrayBuffer(44 + target * 2);
  const v = new DataView(buf);
  const wstr = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  wstr(0, "RIFF"); v.setUint32(4, 36 + target * 2, true); wstr(8, "WAVEfmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, SR, true); v.setUint32(28, SR * 2, true); v.setUint16(32, 2, true);
  v.setUint16(34, 16, true); wstr(36, "data"); v.setUint32(40, target * 2, true);
  for (let i = 0; i < target; i++) {
    const s = samples.length ? samples[i % samples.length] : 0;
    v.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, Math.round(s * 32767))), true);
  }
  return buf;
}

function nulltest(a: Uint8Array, b: Uint8Array) {
  const n = Math.max(a.length, b.length);
  let diffCount = 0, firstDiff = -1, maxResidue = 0;
  const residue = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const d = ((a[i] ?? 0) - (b[i] ?? 0)) / 128;
    residue[i] = d;
    const ad = Math.abs(d);
    if (a[i] !== b[i]) { diffCount++; if (firstDiff < 0) firstDiff = i; if (ad > maxResidue) maxResidue = ad; }
  }
  return { isNull: diffCount === 0, diffCount, total: n, firstDiff, maxResidue, residue };
}

const json = (o: any, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", ...CORS } });

export default {
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    try {
      if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
      if (req.method === "GET" && url.pathname === "/")
        return new Response(FACE, { headers: { "content-type": "text/html; charset=utf-8" } });

      if (req.method === "POST" && url.pathname === "/api/snapshot") {
        const body = await req.json<any>();
        const bytes = decode(body.data ?? body);
        const samples = toSamples(bytes);
        return json({
          bytes: bytes.length,
          sha256: await sha256(bytes),
          peaks: peaks(samples),
          duration_samples: samples.length,
        });
      }

      if (req.method === "POST" && url.pathname === "/api/audify") {
        const body = await req.json<any>();
        const bytes = decode(body.data ?? body);
        return new Response(wav(toSamples(bytes)), { headers: { "content-type": "audio/wav", ...CORS } });
      }

      if (req.method === "POST" && (url.pathname === "/api/nulltest" || url.pathname === "/api/nulltest/wav")) {
        const body = await req.json<any>();
        const a = decode(body.a), b = decode(body.b);
        const r = nulltest(a, b);
        if (url.pathname.endsWith("/wav"))
          return new Response(wav(r.residue), { headers: { "content-type": "audio/wav", ...CORS } });
        return json({
          null: r.isNull, diffCount: r.diffCount, total: r.total,
          firstDiff: r.firstDiff, maxResidue: Math.round(r.maxResidue * 1000) / 1000,
          sha256_a: await sha256(a), sha256_b: await sha256(b),
        });
      }

      return json({ error: "not_found" }, 404);
    } catch (e: any) {
      return json({ error: "bad_request", message: String(e?.message ?? e) }, 400);
    }
  },
};
