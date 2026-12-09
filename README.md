# DiffOps — hear the difference

Any input, mechanically reduced to a DSP snapshot. Audify it, see it,
null-test it. Files never leave the device.

- Load two states (A and B): file or pasted text/code/data
- Play each state (audification), or both in stereo (A left, B right)
- Picture-over-picture overlay animation
- NULL TEST: byte-exact verdict — NULL (identical) or NOT NULL, with
  the difference counted and the first differing position located
- Play the difference signal alone

Exact null only. Silence, or the difference itself — nothing between.

## Backend (the actual engine)
`src/index.ts` is a Cloudflare Worker — the mechanical reductions live
server-side; front-ends make API calls (the ecosystem's serving model).

- `GET  /` — the demo face (thin client)
- `POST /api/snapshot` `{data:{text}|{base64}}` → `{bytes, sha256, peaks, duration_samples}`
- `POST /api/audify` → `audio/wav` of the input, played straight
- `POST /api/nulltest` `{a, b}` → `{null, diffCount, total, firstDiff, maxResidue, sha256_a, sha256_b}`
- `POST /api/nulltest/wav` → `audio/wav` of the difference signal alone

Deploy: `npm i && npx wrangler deploy` → `diffops.<account>.workers.dev`
(the dev origin is for the API; public faces belong on Pages, per the
serving model).
