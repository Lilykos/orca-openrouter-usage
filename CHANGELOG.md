# Changelog

## 1.7.0

A structural cleanup release. No new permissions and no settings or visible workflow changes.

- **DeepSeek-only accounts now refresh in the background.** Previously, a DeepSeek key without an OpenRouter key only updated when the panel was used; the timer and startup now refresh whichever account is configured, with the same low-balance alert and panel update.
- **Money reads the same everywhere.** Status-bar, tooltip and notification amounts now use the panel's grouping and sub-cent precision, so `$1,234.50` no longer appears as `$1234.50` outside the panel.
- Refreshes write less to storage: the unused intraday snapshot history is no longer saved, and old installs have that legacy data cleared on the next cache wipe.
- Internal report, worker, provider and panel code was consolidated behind shared date, formatting, storage, settings, alert, status-bar and refresh services. Behaviour and exported CSVs remain unchanged.
- Coverage now runs in GitHub Actions as well as locally: panel rendering checks, all unit tests, TypeScript and manifest validation. The checks also guard the version, panel icon and README image references against drift.

## 1.6.0
- Add provider icons and a banner Settings control, and use consistent Disconnect actions for both accounts.
- Keep DeepSeek history when reconnecting the same key, and serialize balance updates and account changes to prevent overlapping operations from corrupting or restoring old data.
- Reject malformed balance responses instead of treating blank amounts as zero. Handle empty OpenRouter retry headers and invalid credit totals safely.

## 1.5.6

- **The orca in Orca's sidebar tab.** The panel's icon in the right sidebar is now the logo (a leaping orca whose tail forks into three connectors with nodes) instead of the generic gauge. It is drawn in Orca's theme colour, so it suits light and dark.
- Needs Orca 1.4.274 or later, the first version that accepts a custom panel icon. No new permissions.

## 1.5.5

A simpler banner, and DeepSeek Stats.

- **A simpler banner.** The orca on the left and one number: the credits left across all your accounts (OpenRouter, plus DeepSeek when it is in dollars). The title, the runway line and the Add credits button are gone; the runway warning still appears under the banner when it matters, and **Add OpenRouter credits** and **Top up DeepSeek** are now in the ⋯ menu.
- **Today lists every connected account.** With a DeepSeek key, Today shows the combined total and one row per account in its own colour (OpenRouter blue, DeepSeek teal). With only OpenRouter it stays as it was.
- **DeepSeek Stats.** The DeepSeek card is renamed and shows everything that is known or can be worked out: balance, spent today, over 7 days and this month (with a month projection), spend per day for 14 days, the balance trend, when it runs out, the top-ups seen, how long it has been tracked, and what DeepSeek itself reports (status, topped up, granted). Estimates are marked ≈ and kept apart from what DeepSeek reports. Accounts tracked before this version get their daily history rebuilt from the readings already kept.
- **A different colour.** The DeepSeek card has a teal tint and border so it reads as its own account.
- The embedded banner font is gone, since the banner has no title any more.
- No new permissions.

## 1.5.0

DeepSeek as a first-class account, and spend by agent.

- **DeepSeek in the banner.** With a DeepSeek key saved, a small chip in the banner shows its balance and days left, and turns amber when it runs short. Click it to jump to the DeepSeek card.
- **Today adds both accounts.** With a DeepSeek balance in dollars, Today shows OpenRouter plus DeepSeek (the same figure as the status bar) with each account's share underneath. The month tile says it is OpenRouter's.
- **A clearer DeepSeek card.** It starts open, shows a balance line for the last two weeks, marks spent today as an estimate, and explains in plain text, not a hover, that DeepSeek only shares a balance and spend is worked out from how it drops.
- **Add DeepSeek without leaving Usage.** Until a key is saved, a slim "Track DeepSeek too" strip offers it, with the key form right there; × hides it for good, and Settings still has the option.
- **DeepSeek low-balance alert.** The Low balance setting now also covers a DeepSeek balance in dollars, and a used-up balance notifies too. One notification per drop, again only after it recovered.
- **Accounts in Settings.** OpenRouter and DeepSeek are listed the same way: a status badge (Connected, Key rejected, Not connected), the masked key, and what the plugin reads with it.
- **Spend by agent.** OpenRouter reports no per-session or per-agent data, so you label keys instead: open a key on the Keys tab, set **Used by** (Claude Code, Codex, n8n, anything you type), and Keys shows a stacked bar and list of spend per agent, with the label on each key. Labels stay in the plugin's own storage and go when you switch to another OpenRouter account.
- **A new look.** A new logo: a leaping orca whose tail fans out into connectors, one per model. It is the plugin's icon, cover and GitHub logo, and the credits banner now carries the same orca, tinted by whichever banner colour you pick (quiet or Vivid, light or dark). All six listing screenshots are new.
- No new permissions.

## 1.4.0

- Optional **DeepSeek** account. Add a DeepSeek API key under Settings → Account and a collapsible DeepSeek card appears on Usage: its header shows the balance left and today's spend, and open it shows the balance, spent today and days left side by side, with the topped-up and granted amounts and a Top up link. Without a key nothing DeepSeek-related is shown.
- DeepSeek's API reports a balance, not usage, so the plugin reads the balance every refresh. Spent today is the drop since midnight UTC, ignoring top-ups, so it is approximate; days left use the last 7 days of readings and need about 12 hours of readings.
- Warnings under the banner when the DeepSeek balance is used up, has about 3 days or less left, or the key is rejected.
- Settings → Account lists OpenRouter and DeepSeek by name, each with Test connection, Replace key and Disconnect or Remove. Testing DeepSeek also takes a fresh balance reading.
- The DeepSeek key is verified, stored in Orca's encrypted secrets and only used for `GET https://api.deepseek.com/user/balance`. Removing it forgets the key and every reading.
- The status bar shows only what you spent today: OpenRouter, plus DeepSeek when it is in dollars. Hover it for each account's balance and today's spend; click it to show or hide the right sidebar. It turns amber or red when either account runs low. The old "Next to credits" choice is gone.
- Fixed: changing a setting right after opening Settings could be undone by the settings loading in.

## 1.3.0

A redesign: one answer first, detail on demand.

- Three tabs instead of five: **Usage**, **Keys** and **Settings**. The Ledger and the separate Models tab are folded into Usage.
- The banner keeps the **OpenRouter Usage** title in Outfit, a display font embedded in the panel, with the credits left, how long they last at your recent rate, and an **Add credits** button. Its colour is a setting (purple, gold, teal, rose or graphite) and **Vivid** makes it bold, with a half-size live preview beside the controls in Settings. Both are regular plugin settings, so they also appear in Orca's settings. When credits run short, the banner keeps your colour and shows a warning icon; the warnings below it carry the details.
- Warnings sit under the banner, each with an × to close it: credits running out, keys near or at their limit, keys expiring or expired, and a monthly budget being passed. A closed warning comes back only when its details change, such as a new day or month or a new key problem.
- **Usage** leads with Today and this month (with budget progress), then a one-colour daily chart with your 7-day burn drawn over the days it averages. Hover a bar to read that day's total; click it to select the day, and the Models list and Token mix switch to it.
- Spend, Models, Token mix and Activity each sit in a quiet card, so the page reads as a few calm blocks.
- Models sit in a fixed-height box that scrolls inside, with every model listed, so the page does not jump around. Click a model to open its details inline (requests, cost per request, change against the previous period, tokens, cache hit, cost per 1M tokens) and see its share in every bar.
- **Token mix** is four numbers that follow the range or the selected day: cached prompt, uncached prompt, completion and reasoning, with the cache hit rate and the prompt-to-output ratio.
- Token mix and Activity start closed, each with an arrow to open it and a one-line summary while closed (cache hit, total). What you open stays open.
- The **activity heatmap** covers 26 weeks, follows Cost or Tokens, and selects a day when you click it, widening the range when needed.
- **Keys** follows the same design: a card with its own 7D, 30D and All switch, keys listed with their share of spend, badges only when a key needs attention, and an amber limit line when one is near its limit. Click a key for today, this week, this month, all time, its limit, expiry and label. Keys under 1% of the range's spend fold behind a faded button unless they need attention; inactive keys fold away under an arrow.
- Settings keep the same options, grouped into Account, Appearance, Alerts and budgets, Status bar and Data. CSV export moved to the ⋯ menu.
- The page no longer shows a scrollbar that comes and goes and shifts the layout.
- Follows Orca's light and dark themes for the charts and accents as well as the surfaces.
- No new permissions. Orca may ask you to review the new banner settings when you update.

## 1.2.0

- The daily chart's tooltip now lists every model used that day, largest first, instead of lumping the smaller ones into **Other**. The bars still colour the range's top 5 models; the rest stay grey and keep a grey swatch in the tooltip. A model outside the range's top 5 used to be hidden in Other, even on days it ranked high.
- Hover or focus a day in the **Ledger** to see every model's share of that day, like the chart.
- Today's bar no longer calls its spend "Other": it says "All models (not split yet)", because today's total comes from key totals that are not broken down by model.
- No new permissions or settings.

## 1.1.0

- Compare spend over 7 or 30 completed UTC days with the preceding equal period, including per-model changes. Comparisons wait for sufficient history and handle new spend without infinite percentages.
- Export daily totals, models or API keys as CSV for the selected range and BYOK setting. Files include UTC bounds, label approximate today, leave unknown amounts blank and protect against spreadsheet formula injection.
- Optional monthly budget: Overview progress and an alert when actual or projected spend exceeds the limit. Alerts respect notification settings, recover after spending falls below the limit and reset each UTC month. Usage is never blocked.
- API key health: expiring/expired badges, near/exhausted-limit warnings and reset periods. Limit meters use the API's remaining allowance rather than lifetime usage.
- BYOK totals now follow the setting for Today, monthly figures, lifetime key spend, the status bar and daily-budget alerts. BYOK-only activity is fetched too; external BYOK costs do not shorten OpenRouter credit runway.
- Follow Orca's interface font, with fallbacks for older versions. Retains support for Orca 1.4.248 and the same permissions.
- Make worker fixtures independent of the calendar; add regression checks for the new features, CSV save/cancel/error flows and font preferences.

## 1.0.0

First stable release.

- New **This month** tile on the Overview: spend so far this UTC month (including today) and where it lands at your recent daily rate. It follows your BYOK setting and ignores the range switch.
- Replaces the Reasoning tokens tile, which is still in the token mix and in each model's details drawer.
- More automated checks: the Models list's "Show more / Show less" toggle and the new tile are covered by the panel checks.

## 0.1.0

First release.

- Banner with credits left, projected days left at the recent burn rate, and today's (approximate) spend.
- Tabs: Overview (stat tiles, daily spend or tokens by model, credits today), Models (share bar, ranked list, details drawer, token mix), Keys (spend per API key for 7d, 30d or all time, limits, last use), Ledger (newest-first days, activity calendar) and Settings.
- Settings: management key with verification and connection test, refresh interval, low-balance alert, daily budget, desktop notifications, status bar item and what it shows, BYOK counting.
- Status bar item with credits left and today's spend or days left; turns amber or red as credits run low, and red if OpenRouter rejects the key.
- Refreshes when the panel is opened with stale data; clear messages for offline, revoked-key and no-keyring cases; works for a brand-new account.
- Read-only: the plugin only sends GET requests; the key lives in the OS keyring and never reaches the panel.
