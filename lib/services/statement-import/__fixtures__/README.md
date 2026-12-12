# Statement fixtures

All files here are **synthetic** — written by hand, not exported by a bank.

- `generic.csv` — a generic CSV with a preamble, used for the custom column mapping.
- `tbc-synthetic.csv`, `bog-synthetic.csv` — shaped after the header names the
  TBC / Bank of Georgia presets guess (see `../presets.ts`). They are **not**
  real exports and do not prove the presets match the banks' files.

When real, anonymised exports are available (phase 6 spec §9 step 6.1), add
them here (e.g. `tbc-2026-11.xlsx`, `bog-2026-11.xlsx`), adjust the aliases in
`presets.ts` until `presets.test.ts` passes on them, and set `verified: true`.
