# Front end — called in, not built here

This repo is the **backend** (Worker + API). It deliberately has no
front end of its own beyond the thin demo face at `GET /`.

The real faces already exist in the ecosystem, and they call this
Worker in:

- **tapeflow** (`dno-luigi/tapeflow`, tapeflow.ai-n.workers.dev) —
  the deck. Its DIFFOPS overlay (CARDS / PULSE / TAKES) is the
  intended display surface for differential results: SOURCE,
  INSPECTED, HELD, CHANGED, UNRESOLVED, OPERATOR.
- **trnv** (`dno-luigi/trnv`, trnv.ai-n.workers.dev) — the live
  communicator face; same dial grammar, present tense.

## Contract for the faces
Base URL: the deployed Worker origin (Pages faces call it by API;
do not expose the workers.dev origin as a public product surface —
route public faces through Pages per the serving model).

- `POST /api/snapshot` `{data:{text}|{base64}}`
  → `{bytes, sha256, peaks[920], duration_samples}`
- `POST /api/audify` `{data}` → `audio/wav` (input played straight)
- `POST /api/nulltest` `{a:{...}, b:{...}}`
  → `{null, diffCount, total, firstDiff, maxResidue, sha256_a, sha256_b}`
- `POST /api/nulltest/wav` `{a, b}` → `audio/wav` (difference signal)

CORS is open (`*`) on the API so the deck faces can call it from
their own origins. Verdicts are exact-null only (D3): the API has
no "close" state, and the faces should not invent one.
