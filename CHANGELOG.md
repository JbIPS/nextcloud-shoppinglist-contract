# Changelog

## v1 (draft)

First version, extracted from Pantry's `CONTRACT.md`.

Changes from that first draft:

- `household` in the list response is optional (`string | null`).
- Providers may merge incoming items into existing ones. Merging into a
  checked item reopens it with the incoming quantity.
- Parsing (`name`, `quantity`, `unit`) is the consumer's job; `raw` stays
  required.
- The add-items response is `{ items: [{ id, merged }], count }`, one entry per
  request item in request order, instead of `{ created: [{ id }], count }`.
