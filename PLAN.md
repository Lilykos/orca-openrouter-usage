# OpenRouter Usage: original plan (historical)

> [!NOTE]
> **Historical document.** This is the plan written before the first release, kept for the record and for the endpoint facts in [section 3](#3-data-sources-verified-against-the-openrouter-docs-2026-11-10), which still describe the data layer the plugin uses. It is **not** a description of the current plugin. The product spec and architecture first written here were superseded by the 1.3.0 redesign and the move to TypeScript, and were removed in #15. For what ships today read `README.md` and `CHANGELOG.md`; for the current source see `src/worker.ts`, `src/core/*.ts` and `src/services/*.ts`, with tests importing `orca/testing`. `orca-plugin.json` is the authority on the version and the minimum Orca version.

Status: historical. It was last updated for the 1.4.0 era; the plugin is now at 1.6.0 (`orca-plugin.json`, `CHANGELOG.md`). Install: `orca plugin install Lilykos/orca-openrouter-usage`.

## 1. Decisions so far

| # | Decision | Notes |
|---|---|---|
| 1 | **Management key is required** | Gives access to `/credits`, `/activity`, `/keys`. A regular key alone cannot list keys or read credits. |
| 2 | **Visual target: Usage Insights**, with ideas from the iOS tracker | HTML panel with hand-drawn SVG charts, not the stock components panel. |
| 3 | **Publish when polished** | Private/dev-loaded until then. Repo and catalog work is the last phase. |
| 4 | Regular key **dropped** | It added nothing the management key does not already cover; no field, secret or UI remains. |

Open: I could not identify an app called "Token Ledger". The closest match is *AI Token Usage Tracker* (App Store id 6760191068, an Anthropic-cost tracker). If you meant another app, send its name or a screenshot and I will adjust the product spec (since removed; see the note above).

## 2. What Orca lets a plugin do

| Constraint | Consequence |
|---|---|
| Panels are sandboxed with no network | All OpenRouter calls happen in a **`trusted-worker`**; the panel calls it with `orca.plugin.request(name, input)`. |
| `secrets:own` is encrypted by the OS keyring | Both keys live in secrets. Never in `settings` (plaintext) or `storage`. |
| A worker with a status bar item stays running while enabled | The worker can poll and keep a status bar pill current. |
| HTML panels can draw anything (SVG, canvas) | Charts are inline SVG, as in Usage Insights. No chart library needed. |
| Running code needs user approval | Show the user `orca plugin inspect` output; never approve on their behalf. |
| Worker `fetch` is **unverified** | Docs only say panels have no network. Phase 0 proves the worker can reach `openrouter.ai`. |

## 3. Data sources (verified against the OpenRouter docs, 2026-11-10)

Base URL `https://openrouter.ai/api/v1`, header `Authorization: Bearer <key>`.

| Need | Endpoint | Key | Response fields we use |
|---|---|---|---|
| Money available | `GET /credits` | Mgmt | `data.total_credits`, `data.total_usage` (remaining = credits - usage) |
| Spend, tokens, models by day | `GET /activity?date=YYYY-MM-DD` | Mgmt | per row: `date, model, model_permaslug, endpoint_id, provider_name, usage, byok_usage_inference, requests, prompt_tokens, completion_tokens, reasoning_tokens, cached_tokens` |
| Per-key spend and limits | `GET /keys?include_disabled=true&offset=N` | Mgmt | `hash, name, label, disabled, limit, limit_remaining, limit_reset, usage, usage_daily, usage_weekly, usage_monthly, byok_*, created_at, last_used_at, expires_at, workspace_id` |
| Today's spend | derived | Mgmt | sum of `usage_daily` across `/keys` |
| One key's view (optional) | `GET /key` | Any | `is_free_tier`, `free_model_daily_requests{used,limit,remaining}`, `budgets[]`, `effective_budget` |
| Model names and pricing (for cost per 1M tokens) | `GET /models` | none | `id, name, pricing` |

Per-key and per-workspace filters exist: `/activity?api_key_hash=...` and `group_by=workspace`.

Facts that shape the design:

- **`/activity` covers the last 30 completed UTC days and excludes today.** So "today" cannot come from it. We build today from `/keys` `usage_daily`, and an intraday curve from our own snapshots (below).
- **One call returns everything.** `/activity` with no `date` returns all 30 completed days in a single response (214 rows in testing). Finished days never change, so we store them permanently and merge; no per-day fan-out is needed. (`date` still works for a single day.)
- **Ranges:** 7d and 30d are real. "90d / All" are built from our own stored history, so they only grow from install onward. We label that honestly ("since you installed").
- **Pagination:** `/keys` returns up to 100 per page; walk `offset`.
- No documented rate limits, but `/keys` can 429. Back off and keep serving cache.
- The docs say OAuth-created keys are not listed; in testing they **are** listed (named `OAuth: <host>`, so duplicate names are possible: key rows by `hash`).

### Phase 0 findings (verified 2026-11-10 against a real account)

| Question | Result |
|---|---|
| Can a worker `fetch` the network? | **Yes.** `GET /models` from a worker returned 200 with 469 models. |
| `/credits` with a regular key | **Works (200)**, contrary to the docs. The management key is still required for `/activity` and `/keys`. |
| `/activity` with a regular key | 403. |
| `/key` | Works with either key. `is_management_key` tells us which kind it is, so key verification can check it. |
| Today in `/activity` | 400 "Date must be within the last 30 (completed) UTC days". Dates older than the window return 200 with no rows. |
| `/activity` row shape | Has `date` as `"YYYY-MM-DD 00:00:00"`, plus `byok_requests`, which the docs omit. Parse the date by its first 10 characters. |
| `/keys` | Returns every key in the account, including OAuth ones; usage values are lifetime totals per key. |
| Cache tokens | `cached_tokens` is large relative to `prompt_tokens` (heavy prompt caching), so cache hit rate is a worthwhile tile. |
| Many rows per model | The same model appears once per provider/endpoint per day (32 rows for one day), so aggregation by `model` must sum across `endpoint_id`. |

## 4. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Management key can create and delete keys | Plugin only issues `GET`s, and the code is structured so a non-GET is impossible (client exposes only `get`). State this in the README and the approval screen. |
| Key leakage | Secrets store only; never logged, never sent to the panel, masked in the UI, excluded from errors. |
| API fields change | Parse defensively; unknown or missing fields degrade to "n/a" rather than a crash. |
| 30 calls on first load | Concurrency limit, progressive rendering as days arrive, permanent cache of finished days. |
| History shorter than 90d | Label ranges honestly; history accumulates from install. |
| Worker restarts lose memory | Everything that must survive lives in `orca.storage`. |
| "Today" is approximate | Hatched bar plus tooltip explaining the source (key totals). |
| OpenRouter or ledger-app naming confusion | Our own branding and icon; no OpenRouter logo use without checking their brand terms before publishing. |

## 5. Out of scope for v1

Per-Orca-workspace attribution (OpenRouter does not know which workspace called it; a later idea is to map keys to projects), multi-account, non-USD currencies, widgets, editing or creating keys from the plugin. (Still out of scope today, except that DeepSeek can be added as a second account.)
