// DiffOps — transitional state management, as a Worker.
//
// THE LOGIC (the Architect's, not a re-derivation):
//   Differential Operations = transitionary state management.
//   A state is acquired and SEALED (snapshot). A transition happens —
//   in this stack, a transition is a CALL to another organ. The new
//   state is sealed. The differential lives between the two seals:
//   provable, locatable, reversible.
//
//   The organs are reached by SERVICE BINDING (env.PULSE / env.ARA /
//   env.TRUTH) — worker to worker, inside Cloudflare. Never by
//   public API call: the edge can challenge or block; a binding
//   cannot. Bindings are declared in wrangler.toml.
//
//   POST /call { target:"ARA"|"PULSE"|"TRUTH", path, payload }
//     1. seal the state being sent        (stateBefore)
//     2. make the call, by binding        (the transition)
//     3. seal the state that returns      (stateAfter)
//     4. seal the transition itself       (seal = H(before|after))
//     5. audify THE CALL — the transition, played straight
//     6. offer the seal record to TRUTH, the ledger, by binding
//   -> { seal, stateBefore, stateAfter, differential, ledgered }
//   GET / -> the demo face.
//
// No LLM anywhere in this file. Mechanical reduction only.

import { FACE } from "./face";

interface Env {
  PULSE: Fetcher;
  ARA: Fetcher;
  TRUTH: Fetcher;
}

const SR = 22050;

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, GET, OPTIONS",
  "access-control-allow-headers": "content-type",
};

function encode(input: any): Uint8Array {
  if (input == null) return new Uint8Array(0);
  if (typeof input === "string") return new TextEncoder().encode(input);
  return new TextEncoder().encode(JSON.stringify(input));
}

function decode(input: any): Uint8Array {
  if (input == null) return new Uint8Array(0);
  if (typeof input.text === "string") return new TextEncoder().encode(input.text);
  if (typeof input.base64 === "string") {
    const bin = atob(input.base64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return encode(input);
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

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

function differential(a: Uint8Array, b: Uint8Array) {
  const n = Math.max(a.length, b.length);
  let diffCount = 0, firstDiff = -1, maxResidue = 0;
  const residue = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const d = ((a[i] ?? 0) - (b[i] ?? 0)) / 128;
    residue[i] = d;
    if (a[i] !== b[i]) { diffCount++; if (firstDiff < 0) firstDiff = i; const ad = Math.abs(d); if (ad > maxResidue) maxResidue = ad; }
  }
  return { isNull: diffCount === 0, diffCount, total: n, firstDiff, maxResidue, residue };
}

const json = (o: any, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", ...CORS } });

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    try {
      if (req.method === "OPTIONS") return new Response(null, { headers: CORS });

      if (req.method === "GET" && url.pathname === "/")
        return new Response(FACE, { headers: { "content-type": "text/html; charset=utf-8" } });

      // ——— THE operation: a bound call, sealed at both ends ———
      if (req.method === "POST" && url.pathname === "/call") {
        const body = await req.json<any>();
        const target = String(body.target || "").toUpperCase();
        const path = typeof body.path === "string" && body.path.startsWith("/") ? body.path : "/";
        const fetcher = (env as any)[target] as Fetcher | undefined;
        if (!fetcher) return json({ error: "unknown_target", target }, 400);

        // 1. seal the state being sent
        const sentBytes = encode(body.payload ?? body.data ?? "");
        const stateBefore = await sha256(sentBytes);

        // 2. make the call — by service binding, never the public edge
        const resp = await fetcher.fetch("https://binding" + path, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: sentBytes,
        });
        const returnedBytes = new Uint8Array(await resp.arrayBuffer());

        // 3. seal the state that returns
        const stateAfter = await sha256(returnedBytes);

        // 4. seal the transition itself
        const seal = await sha256(new TextEncoder().encode(stateBefore + "|" + stateAfter));

        // 5. audify THE CALL: sent state, then returned state, played straight
        const callBytes = new Uint8Array(sentBytes.length + returnedBytes.length);
        callBytes.set(sentBytes, 0); callBytes.set(returnedBytes, sentBytes.length);

        // 6. offer the seal record to the ledger (TRUTH), by binding;
        //    reported honestly — ledgered is true only if Truth accepts.
        let ledgered = false;
        try {
          const rec = { seal, target, path, stateBefore, stateAfter, at: new Date().toISOString() };
          const lr = await env.TRUTH.fetch("https://binding/api/truth/log", {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify(rec),
          });
          ledgered = lr.ok;
        } catch { ledgered = false; }

        const diff = differential(sentBytes, returnedBytes);
        if (url.searchParams.get("format") === "wav")
          return new Response(wav(toSamples(callBytes)), { headers: { "content-type": "audio/wav", ...CORS } });

        return json({
          seal, target, path,
          stateBefore, stateAfter,
          httpStatus: resp.status,
          differential: {
            null: diff.isNull, diffCount: diff.diffCount, total: diff.total,
            firstDiff: diff.firstDiff, maxResidue: Math.round(diff.maxResidue * 1000) / 1000,
          },
          callPeaks: peaks(toSamples(callBytes)),
          ledgered,
        });
      }

      // ——— raw reductions, kept for the faces ———
      if (req.method === "POST" && url.pathname === "/api/snapshot") {
        const body = await req.json<any>();
        const bytes = decode(body.data ?? body);
        return json({ bytes: bytes.length, sha256: await sha256(bytes), peaks: peaks(toSamples(bytes)), duration_samples: bytes.length });
      }
      if (req.method === "POST" && url.pathname === "/api/audify") {
        const body = await req.json<any>();
        return new Response(wav(toSamples(decode(body.data ?? body))), { headers: { "content-type": "audio/wav", ...CORS } });
      }
      if (req.method === "POST" && (url.pathname === "/api/nulltest" || url.pathname === "/api/nulltest/wav")) {
        const body = await req.json<any>();
        const diff = differential(decode(body.a), decode(body.b));
        if (url.pathname.endsWith("/wav"))
          return new Response(wav(diff.residue), { headers: { "content-type": "audio/wav", ...CORS } });
        return json({ null: diff.isNull, diffCount: diff.diffCount, total: diff.total, firstDiff: diff.firstDiff, maxResidue: Math.round(diff.maxResidue * 1000) / 1000 });
      }

      return json({ error: "not_found" }, 404);
    } catch (e: any) {
      return json({ error: "bad_request", message: String(e?.message ?? e) }, 400);
    }
  },
};
