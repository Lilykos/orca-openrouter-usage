> [!IMPORTANT]
> **Also available: [fishbone API Usage](https://github.com/Lilykos/fishbone-api-usage).** It tracks OpenRouter and DeepSeek side by side, and is a separate plugin with its own keys, settings and history, so connect your accounts again there.

<div align="center">

<img src="images/logo.svg" width="160" alt="OpenRouter Usage logo: a leaping orca whose tail fans out into connectors to models">

# OpenRouter Usage

**Credits, spend and runway for [OpenRouter](https://openrouter.ai), in your [Orca](https://orca.dev) sidebar.**

[![Release](https://img.shields.io/github/v/release/Lilykos/orca-openrouter-usage?color=7c6cf2)](https://github.com/Lilykos/orca-openrouter-usage/releases)
[![Checks](https://github.com/Lilykos/orca-openrouter-usage/actions/workflows/test.yml/badge.svg)](https://github.com/Lilykos/orca-openrouter-usage/actions/workflows/test.yml)
[![Orca](https://img.shields.io/badge/Orca-1.4.274%2B-7c6cf2)](https://orca.dev)
[![License: MIT](https://img.shields.io/badge/license-MIT-7c6cf2)](LICENSE)

[Features](#what-it-shows) · [How it works](#how-it-works) · [Install](#install) · [Setup](#setup) · [Data and limits](#data-and-limits) · [Develop](#develop)

</div>

- **Know your runway:** credits left, how long they last at your recent rate, and warnings before they run out.
- **See where it goes:** spend and tokens by day, model and key, with a 26-week activity heatmap.
- **Keep keys in check:** per-key limits, monthly budgets and alerts, with CSV exports.
- **Optional DeepSeek:** add a DeepSeek key to see its balance, today's spend and days left beside OpenRouter's: the banner adds the balances up and Today lists each account.
- **Spend by agent:** label each key with the agent that uses it and see Claude Code, Codex and the rest side by side.
- **At a glance:** today's spend in the status bar.

Requires Orca 1.4.274 or later and an OpenRouter **management key** (OpenRouter Settings, Management Keys).

```
orca plugin install Lilykos/orca-openrouter-usage
```

Orca shows what the plugin can access and asks you to approve it. Then paste your management key in the panel.

<table>
  <tr>
    <td width="50%"><img src="images/screenshot-overview.png" alt="Usage with a gold banner showing the orca and credits left, warnings and a budget meter"><br><sub><b>Credits, budget and warnings</b></sub></td>
    <td width="50%"><img src="images/screenshot-models.png" alt="A selected day with its models and token mix"><br><sub><b>A day, its models, its tokens</b></sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="images/screenshot-ledger.png" alt="Token mix and a 26-week activity heatmap"><br><sub><b>Token mix and 26 weeks of activity</b></sub></td>
    <td width="50%"><img src="images/screenshot-keys.png" alt="Spend by agent as a stacked bar, then every API key with its agent label and limit meter"><br><sub><b>Every key, and the agent behind it</b></sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="images/screenshot-deepseek.png" alt="The banner adding both accounts up, Today split by account, and the DeepSeek Stats card"><br><sub><b>OpenRouter and DeepSeek side by side</b></sub></td>
    <td width="50%"><img src="images/screenshot-settings.png" alt="Settings with OpenRouter and DeepSeek listed as connected accounts and a live banner preview"><br><sub><b>Two accounts, your rules</b></sub></td>
  </tr>
</table>

## How it works

<p align="center"><img src="images/how-it-works.svg" alt="Diagram: OpenRouter and optional DeepSeek feed a background worker, which feeds the Orca panel, status bar and alerts" width="100%"></p>

A worker in Orca polls your accounts every few minutes with read-only `GET` requests and keeps its own history. It talks only to OpenRouter and, if you add one, DeepSeek. The panel only ever sees the numbers, never your key.

## What it shows

- The **credits banner**: the orca and one number, the credits left across every account that can be added up (OpenRouter, plus DeepSeek when it is in dollars). Its colour is a setting (purple, gold, teal, rose or graphite) with a **Vivid** switch; Settings shows a half-size live preview. Top up either account from the ⋯ menu.
- **Warnings** under the banner, each closable with an ×: credits running short, keys near or at their limit, keys expiring or expired, a passed monthly budget, and DeepSeek running low, used up or rejected.
- **Usage** and **Keys** tabs, with Settings opened from the cog on the credits banner.
- **Usage**
  - Today and this month, with an optional monthly budget meter.
  - A one-colour daily chart for 7D, 30D or All, in Cost or Tokens. Hover a bar for that day's total; click a bar or a heatmap day to select it.
  - **Models** in a fixed-height box that scrolls, with each model's share; click a model for its details inline.
  - **Token mix** as four numbers (cached prompt, uncached prompt, completion, reasoning) with the cache hit rate and the prompt-to-output ratio.
  - A 26-week **activity heatmap**.
  - Token mix and Activity are collapsible, closed by default, each with a one-line summary. Selecting a day switches Models and Token mix to it.
- **Keys** has its own 7D, 30D and All switch. Label a key with the agent that uses it (**Used by**, in its details) and a stacked bar shows spend per agent. Each key shows its share of spend, last use, limit meter, and badges only when something needs attention. Click a key for today, this week, this month, all time, its limit, expiry and label. Keys under 1% of spend fold behind a faded button unless they need attention; inactive keys fold under an arrow.
- **Settings** is grouped into Accounts, Appearance, Alerts and budgets, Status bar and Data. Accounts lists OpenRouter and the optional DeepSeek key, each with a status badge and **Test connection**, **Replace key** and **Disconnect**. CSV export is in the ⋯ menu.
- **Optional DeepSeek**: add a DeepSeek API key, in Settings or from the "Track DeepSeek too" strip on Usage. The banner adds its balance to OpenRouter's and Today lists each account in its own colour. A **DeepSeek Stats** card, tinted teal, shows what DeepSeek reports (balance, topped up, granted, status) and what is worked out here from how the balance moves: spent today, over 7 days and this month, a daily spend chart for 14 days, the balance trend, a month projection, when it runs out, and the top-ups seen. DeepSeek's API reports only a balance, so every spend figure is an estimate that starts from the day tracking began; top-ups are not counted as spend. Without a key the card is hidden.
- A **status bar** item showing only what you spent today (OpenRouter, plus DeepSeek when it is in USD). Its tooltip lists each account's balance and today's spend; clicking it shows or hides the right sidebar. It turns amber or red when credits run low.
- **Notifications** when credits run low or a daily or monthly budget is passed.

## Install

```
orca plugin install Lilykos/orca-openrouter-usage
```

Orca shows what the plugin is allowed to do and asks you to approve it.

Existing marketplace installs update through Orca's marketplace after its catalog indexes the new release. The plugin has requested the same four permissions — storage, secrets, settings and notifications — since 1.0.0, so no release adds capabilities. Orca may still ask you to review what is new when the plugin's settings change, such as the banner colour and Vivid switch (1.3.0), the status bar's click action and the optional DeepSeek key (1.4.0), and provider icons with a banner control in Settings (1.6.0). Version 1.7.0 adds no settings or capabilities; it fixes background refresh for DeepSeek-only accounts, unifies money formatting, and removes unused stored history on the next cache wipe. Your key and settings stay with the existing install.

## Setup

Open the panel and paste your management key; it is verified with OpenRouter before it is saved. The key is stored in Orca's encrypted secrets (OS keyring) and never leaves the worker process; the panel never sees it. Under Settings → Account you can test the connection, replace the key or disconnect it.

A DeepSeek key is optional and added the same way: Settings → Accounts → DeepSeek, **Add DeepSeek key**, or **Add key** on the Usage tab. It is verified once, stored in Orca's encrypted secrets and used only to read the balance.

The rest of Settings holds the refresh interval, the low-balance and daily and monthly budget alerts, notifications, whether the status bar shows today's spend, whether BYOK usage counts, and the banner's colour and Vivid switch.

## Data and limits

All numbers come from OpenRouter's `/credits`, `/activity` and `/keys` endpoints; the plugin only ever sends `GET` requests.

- `/activity` covers the last 30 completed UTC days and excludes today. **Today** is computed from per-key totals, so it is approximate. Longer ranges build up from the day you install.
- Per-key spend is fetched separately with `/activity?api_key_hash=…`. Until that fetch succeeds, an unknown amount shows as a dash and exports as a blank cell.
- Comparisons need at least 14 days of history for 7d and 60 days for 30d; All has no comparison. Coverage is conservatively inferred from the earliest stored activity, so accounts with long idle periods may wait longer. Today is excluded from comparisons.
- BYOK follows the setting for spend and budgets. Credit runway always uses OpenRouter credit spend, excluding external BYOK inference costs.
- CSVs use the selected range and BYOK setting and always export USD spend, even in Tokens mode. Daily exports include approximate today; model exports cover completed days; All-time key exports include lifetime usage. UTC bounds and export time are included. Key hashes and the management key are omitted; formula-like names are prefixed with an apostrophe for spreadsheet safety.
- Monthly figures and today's totals are approximate: deleted keys or other workspaces may not be included in key totals. Budgets use UTC months and alert once while over budget, re-arming after recovery or a budget change.

### DeepSeek (optional)

- The DeepSeek key is verified once, stored in Orca's encrypted secrets, and only used for `GET https://api.deepseek.com/user/balance`.
- DeepSeek's API reports a balance, not usage history, so there is no per-model or daily breakdown. The balance is read at every refresh.
- **Spent today** is the drop in the balance since midnight UTC, ignoring top-ups, so it is approximate.
- **Days left** come from balance readings over the last 7 days, ignoring top-ups, and need about 12 hours of readings.
- Removing the key in Settings forgets it and every reading.

## If something looks wrong

- **"OpenRouter rejected this key"**: the key is mistyped or revoked. Paste a new management key in Settings.
- **"DeepSeek rejected this key"**: replace the DeepSeek key under Settings → Accounts.
- **"Can't reach OpenRouter"**: you are offline or OpenRouter is down; the plugin keeps the last data and retries.
- **"No secure key store"** (Linux): install a keyring service such as gnome-keyring, then save the key again.
- Days (the daily chart, the heatmap, Today) follow **UTC**; Settings shows when a new day starts for you.

## Develop

Prerequisites: the **Orca CLI** for the dev server, unit tests, typecheck and manifest validation, and **Chrome** for the panel checks. The unit tests import `orca/testing`, which only the Orca CLI provides. The plugin has no runtime dependencies, and it adds no network endpoints or capabilities beyond the ones listed under [Data and limits](#data-and-limits).

```
# write the typings this repo's tsconfig extends (once, and again after an Orca upgrade;
# `orca plugin dev load` also refreshes them)
orca plugin types .                   # .orca/types/ (gitignored)

# dev server with checks and screenshots (Orca CLI)
orca plugin dev watch . --check --shot .orca/shots --json

# the full verification set
orca plugin test .                    # unit tests (Orca CLI)
npx -y -p typescript@5.6 tsc -p . --noEmit  # typecheck
orca plugin validate .                # manifest and package validation (Orca CLI)
node scripts/check-panel.mjs          # panel renders, click-through, HTML-injection and image checks (Chrome)

# listing images
./scripts/media/render.sh             # regenerates images/ from scripts/media/*.html
node scripts/media/panel-icon.mjs     # prints the panel icon path; paste it into orca-plugin.json when the logo changes
```

### Checks in CI

GitHub Actions (`.github/workflows/test.yml`) runs the same gate on Ubuntu with Node 22:

- **Panel and images** runs `node scripts/check-panel.mjs` with `PANEL_CHECKS_STRICT=1`. Without that variable a missing Chrome exits 2 and skips the rendering checks; with it the job fails instead, so the badge cannot go green on an unrendered panel.
- **Unit tests and typecheck** installs the pinned Orca CLI from the public Linux release (there is no npm package), then runs `orca plugin types .`, `npx -y -p typescript@5.6 tsc -p . --noEmit`, `orca plugin test .` and `orca plugin validate .`.

The CLI version and the `.deb` SHA-256 are pinned at the top of the `unit` job; bump both after an Orca upgrade. The `.orca/types` typings are generated on every run and never committed, so CI typechecks against the pinned Orca, not a vendored copy.

## Licence

MIT. The OpenRouter and DeepSeek marks are from [LobeHub Icons](https://github.com/lobehub/lobe-icons), under the [MIT licence](branding/LOBEHUB-ICONS-LICENSE.txt); they identify their respective services.
