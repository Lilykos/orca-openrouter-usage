#!/usr/bin/env node
// Regression checks for panel/index.html and the listing images. Needs Node 18+ (CI pins 22) and
// Chrome/Chromium (set CHROME to its path if it is not found). Run from the repo root:
// node scripts/check-panel.mjs
//
// It checks: the inline script parses; every tab and state renders its expected text; no NaN /
// Infinity / undefined leaks into the visible text; hostile model and key names are escaped (HTML
// injection); and the images in the manifest meet Orca's size limits.
//
// Without Chrome the rendering checks are skipped and the script exits 2, so a local run is honest
// about what it did not test. Set PANEL_CHECKS_STRICT=1 to make a missing Chrome a failure instead;
// the CI workflow sets it.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const panelPath = join(root, 'panel/index.html')
const html = readFileSync(panelPath, 'utf8')
const tmp = mkdtempSync(join(tmpdir(), 'orpanel-'))
let failures = 0
const pass = (m) => console.log(`  ok   ${m}`)
const fail = (m) => {
  failures++
  console.log(`  FAIL ${m}`)
}
const section = (m) => console.log(`\n${m}`)

function findChrome() {
  const candidates = [
    process.env.CHROME,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    'google-chrome',
    'google-chrome-stable',
    'chromium',
    'chromium-browser',
    'chrome',
  ].filter(Boolean)
  for (const c of candidates) {
    if (c.includes('/') ? existsSync(c) : spawnSync('which', [c]).status === 0) return c
  }
  return null
}

function dump(chrome, file, hash, budget = 6000) {
  const r = spawnSync(
    chrome,
    ['--headless=new', '--disable-gpu', '--no-sandbox', '--enable-logging=stderr', '--v=0', `--virtual-time-budget=${budget}`, '--dump-dom', `${pathToFileURL(file).href}#${hash}`],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 90_000 },
  )
  const dom = r.stdout ?? ''
  // An empty or app-less dump means Chrome failed or timed out: never let that read as a pass.
  if (!/id="app"[^>]*>\s*<\w/.test(dom)) throw new Error(`Chrome produced no rendered panel for #${hash} (${r.error?.message ?? 'empty DOM'})`)
  return { dom, log: r.stderr ?? '' }
}

const stripScripts = (dom) => dom.replace(/<script\b[\s\S]*?<\/script>/g, '').replace(/<style\b[\s\S]*?<\/style>/g, '')
const visibleText = (dom) => stripScripts(dom).replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ')

// ---- 1. the inline script parses ----
section('Script')
{
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1])
  const main = scripts.sort((a, b) => b.length - a.length)[0]
  const f = join(tmp, 'main.js')
  writeFileSync(f, main)
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' })
  r.status === 0 ? pass('inline script parses') : fail(`script syntax: ${r.stderr.split('\n')[0]}`)
}

const chrome = findChrome()
if (!chrome) {
  const strict = /^(?:1|true|yes)$/i.test(process.env.PANEL_CHECKS_STRICT ?? '')
  console.log(`\nChrome/Chromium not found: the rendering checks did not run (set CHROME).`)
  if (strict) {
    console.log('PANEL_CHECKS_STRICT is set, so this is a failure.')
    process.exit(1)
  }
  console.log('Exiting 2 because PANEL_CHECKS_STRICT is not set; set it to require these checks.')
  process.exit(failures ? 1 : 2)
}

// ---- 2. every view renders what it should, with no junk values ----
section('Views')
const views = [
  ['usage', 'dark', ['Credits left', 'Spend', 'on pace for', 'Models', 'Token mix', 'cache hit', 'Activity']],
  ['usage, light', 'light', ['Credits left', 'Token mix', 'Activity']],
  ['comparison', 'dark', ['previous 7'], { range: '7d' }],
  ['comparison needs history', 'dark,new', ['after more history'], { range: '7d' }],
  ['monthly budget', 'dark,budget', ['Budget $25.00', 'budget']],
  ['tokens measure', 'dark', ['Tokens', 'cache hit', 'tokens in total'], { measure: 'tokens' }],
  ['open sections', 'dark,open', ['prompt to output', 'Cached prompt', 'Click a day to select it']],
  ['7-day range', 'dark', ['last 7 days'], { range: '7d' }],
  ['many models', 'dark,many', ['13 used', 'extra-model-7']],
  ['keys', 'dark,tab=keys', ['API keys', 'active keys', 'small keys', 'Inactive keys', '2 keys']],
  ['key health', 'dark,tab=keys', ['Expires', 'Near limit', 'monthly limit']],
  ['key warnings under the banner', 'dark', ['expires', 'has used 94% of its']],
  ['settings', 'dark,tab=settings', ['Account', 'Appearance', 'Colour', 'Vivid', 'Alerts and budgets', 'Low balance', 'Status bar', "Show today's spend", 'Data', 'Refresh every', 'Count BYOK usage', 'Days follow UTC']],
  ['vivid gold banner', 'dark,banner=gold,vivid', ['Credits left']],
  ['quiet graphite banner, low credits', 'light,low,banner=graphite', ['Credits left', 'days left']],
  ['quiet teal banner', 'dark,banner=teal', ['Credits left']],
  ['vivid teal banner', 'dark,banner=teal,vivid', ['Credits left']],
  ['quiet teal banner, light', 'light,banner=teal', ['Credits left']],
  ['vivid teal banner, light', 'light,banner=teal,vivid', ['Credits left']],
  ['quiet rose banner', 'dark,banner=rose', ['Credits left']],
  ['vivid rose banner', 'dark,banner=rose,vivid', ['Credits left']],
  ['quiet rose banner, light', 'light,banner=rose', ['Credits left']],
  ['vivid rose banner, light', 'light,banner=rose,vivid', ['Credits left']],
  ['setup (not connected)', 'dark,setup', ['management key']],
  ['empty range', 'dark,empty', ['No models in this range']],
  ['stale data', 'dark,stale', ['cached data']],
  ['low balance', 'dark,low', ['days left', 'until around']],
  ['new account (usage)', 'dark,new', ['No models', 'Credits left']],
  ['new account (keys)', 'dark,new,tab=keys', ['No API keys']],
  ['offline', 'dark,offline', ["Couldn't load your usage"]],
  ['revoked key', 'dark,revoked', ["Couldn't load your usage", 'revoked', 'Try again', 'Replace the key in Settings']],
  ['long history (weekly buckets)', 'dark,longhistory', ['Credits left', 'since'], { range: 'all' }],
  ['DeepSeek card with no stats yet', 'dark,deepseek-null,open', ['DeepSeek Stats', 'Soon', 'after 12 h of readings', 'From DeepSeek', 'so far']],
  ['DeepSeek card with a saved key', 'dark,deepseek', ['DeepSeek', '$12.50 left · ≈$0.90 today', 'Today · all accounts', 'DeepSeek', '≈$0.90', '· OpenRouter']],
  ['DeepSeek card opened', 'dark,deepseek,open', ['Balance', 'Spent today', 'Days left', 'Topped up', 'Top up', 'only shares your balance', 'Balance, last', 'DeepSeek Stats', 'Last 7 days', 'This month', 'Spent per day', 'From DeepSeek', 'Worked out here', 'Runs out around']],
  ['the banner adds both accounts up', 'dark,deepseek', ['Credits left · all accounts']],
  ['keys labelled by agent', 'dark,tab=keys,agents', ['Claude Code', 'Codex', 'n8n', 'Not labelled']],
  ['keys with no labels hint at it', 'dark,tab=keys', ['set “Used by”']],
  ['Usage invites a DeepSeek key', 'dark', ['Track DeepSeek too', 'Add key']],
  ['DeepSeek low warning', 'light,deepseek-low', ['DeepSeek has about 2 days left']],
]
// Seeds the panel's remembered range/measure in a temp copy, since the hash only picks tab and state.
function seeded(prefs) {
  const f = join(tmp, `seeded-${Object.values(prefs).join('-')}.html`)
  writeFileSync(f, html.replace('<script>', `<script>try{localStorage.setItem('openrouter-usage:prefs',JSON.stringify(${JSON.stringify(prefs)}))}catch(e){}</script><script>`))
  return f
}

for (const [name, hash, expect, prefs] of views) {
  let dom, log
  try {
    ;({ dom, log } = dump(chrome, prefs ? seeded(prefs) : panelPath, hash))
  } catch (e) {
    fail(`${name}: ${e.message}`)
    continue
  }
  
  const text = visibleText(dom)
  const missing = expect.filter((s) => !text.toLowerCase().includes(s.toLowerCase().replace(/'/g, '')) && !text.toLowerCase().includes(s.toLowerCase()))
  const junk = ['NaN', 'Infinity', 'undefined', '[object'].filter((s) => text.includes(s))
  const errors = log.split('\n').filter((l) => /Uncaught|TypeError|ReferenceError/.test(l))
  const problems = [
    ...(missing.length ? [`missing text: ${missing.join(', ')}`] : []),
    ...(junk.length ? [`junk in UI: ${junk.join(', ')}`] : []),
    ...(errors.length ? [`console error: ${errors[0].slice(0, 120)}`] : []),
  ]
  problems.length ? fail(`${name}: ${problems.join('; ')}`) : pass(name)
}

// ---- 3. hostile names must come out escaped ----
section('HTML injection')
{
  const payload = '<img src=x onerror=window.PWN=1 class=pwn>'
  let poisoned = html
  let hits = 0
  for (const name of ['anthropic/claude-sonnet-4.5', 'openai/gpt-5-mini', 'google/gemini-2.5-flash', 'prod-api', 'staging', 'n8n automations', 'laptop-cli']) {
    for (const q of ["'", '"']) {
      if (poisoned.includes(q + name + q)) {
        poisoned = poisoned.replaceAll(q + name + q, q + name + payload + q)
        hits++
      }
    }
  }
  hits >= 3 ? pass(`poisoned ${hits} mock names`) : fail(`could not find the mock names to poison (${hits}); update the list in this script`)
  const f = join(tmp, 'poisoned.html')
  writeFileSync(f, poisoned)
  for (const tab of ['usage', 'keys', 'settings']) {
    let dom
    try {
      ;({ dom } = dump(chrome, f, `dark,tab=${tab}`))
    } catch (e) {
      fail(`${tab}: ${e.message}`)
      continue
    }
    const body = stripScripts(dom)
    const live = (body.match(/<img\b/g) || []).length
    live === 0 ? pass(`${tab}: no live <img> from hostile names`) : fail(`${tab}: ${live} live <img> element(s) came from hostile data`)
  }
}


// ---- 4. click-through behaviours (a script driven inside the page, like a person would) ----
section('Behaviours')
function drive(hash, steps) {
  const f = join(tmp, `drive-${hash.replace(/\W+/g, '-')}.html`)
  const driver = `<script>(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const results = [];
    const check = (name, ok) => results.push([name, !!ok]);
    const $ = (s) => document.querySelector(s);
    const txt = () => document.body.innerText;
    const click = async (s) => { const el = $(s); if (!el) { check('missing element ' + s, false); return false; } el.click(); await wait(250); return true; };
    try { await wait(900); ${steps} } catch (e) { check('script error: ' + e.message, false); }
    document.body.insertAdjacentHTML('beforeend', '<pre id="__results">' + JSON.stringify(results) + '</pre>');
  })();</script>`
  writeFileSync(f, html.replace('</body>', `${driver}</body>`))
  const { dom } = dump(chrome, f, hash, 45_000)
  const m = stripScripts(dom).match(/<pre id="__results">([\s\S]*?)<\/pre>/)
  if (!m) return [['the driver did not finish', false]]
  return JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'))
}
const report = (results) => results.forEach(([name, ok]) => (ok ? pass(name) : fail(name)))

try {
  report(drive('dark', `
    localStorage.clear();
    const gear = $('.banner [aria-label="Settings"]');
    check('the banner has an accessible settings control', !!gear && gear.getAttribute('aria-pressed') === 'false');
    for (const [tab, marker] of [['keys', 'API keys'], ['settings', 'Alerts and budgets'], ['usage', 'Token mix']]) {
      await click('[data-act="tab"][data-val="' + tab + '"]');
      check('the ' + tab + ' tab shows its content', txt().includes(marker));
    }
    await click('[data-act="range"][data-val="7d"]'); await wait(500);
    check('switching to 7D updates the labels', /last 7 days/.test(txt()));
    await click('[data-act="measure"][data-val="tokens"]'); await wait(500);
    check('switching to Tokens retitles the chart', $('#h-spend') && $('#h-spend').textContent === 'Tokens');
    await click('[data-act="measure"][data-val="cost"]'); await wait(500);
    await click('[data-act="model"]'); await wait(200);
    check('clicking a model opens its details inline', !!$('.mdetail') && /Requests/.test($('.mdetail').innerText) && /Cache hit/.test($('.mdetail').innerText));
    check('a selected model is drawn in the chart', !!$('.chart.sel') && !!$('.chart .b-model'));
    await click('[data-act="model"][aria-expanded="true"]'); await wait(200);
    check('clicking it again closes the details', !$('.mdetail'));
    window.scrollTo(0, 400); await wait(200);
    const before = window.scrollY;
    window.orca.emit('report.changed', { at: Date.now() }); await wait(900);
    check('a background refresh does not move the scroll position', before > 100 && Math.abs(window.scrollY - before) < 5);
    window.scrollTo(0, 0);
    await click('[data-act="tab"][data-val="settings"]');
    await click('[data-act="replace"]');
    const key = $('#mgmt'); key.value = 'sk-or-v1-half-typed'; key.focus();
    window.orca.emit('report.changed', { at: Date.now() }); await wait(900);
    check('a key being typed survives a background refresh', $('#mgmt') && $('#mgmt').value === 'sk-or-v1-half-typed');
    const mins = $('[data-fk="set:refreshMinutes"]');
    if (mins) { mins.focus(); mins.value = '4'; window.orca.emit('report.changed', { at: Date.now() }); await wait(900); }
    const mins2 = $('[data-fk="set:refreshMinutes"]');
    check('a number being typed survives a background refresh', !!mins2 && mins2.value === '4');
    await click('[data-act="disconnect-ask"]');
    check('Disconnect asks for confirmation first', !!$('[data-act="disconnect-yes"]'));
    await click('[data-act="disconnect-no"]');
    check('cancelling keeps the connection', !$('[data-act="disconnect-yes"]') && /reads credits, activity and keys/.test(txt()));
    const toggle = $('[data-set="statusBar"]');
    check('the status bar has one switch and no content picker', !!toggle && !document.querySelector('select[data-set="statusBarContent"]'));
  `))
  report(drive('dark', `
    localStorage.clear();
    await click('[data-act="range"][data-val="30d"]'); await click('[data-act="measure"][data-val="cost"]'); await wait(600);
    const over = (el) => el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
    const bars = () => [...document.querySelectorAll('.chart .hit')];
    check('the chart has a bar for each day', bars().length >= 30);
    const day = bars()[bars().length - 3];
    over(day); await wait(150);
    check('hovering a day shows that day in the readout', /\\d+ models?/.test($('#u-readout').innerText) && !/last 30 days/.test($('#u-readout').innerText));
    check('hovering leaves Models and Token mix alone', /last 30 days/.test($('#h-models').innerText) && /last 30 days/.test($('#h-mix').innerText));
    day.parentNode.querySelector('.hit').dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body })); await wait(150);
    check('leaving the chart puts the range back in the readout', /last 30 days/.test($('#u-readout').innerText));
    const boxH = $('#u-models .mbox').offsetHeight;
    bars()[bars().length - 3].dispatchEvent(new MouseEvent('click', { bubbles: true })); await wait(250);
    check('clicking a bar selects the day', !!$('[data-act="unpin"]') && !!$('.chart .col.dim'));
    check('clicking a day switches Models and Token mix to it', !/last 30 days/.test($('#h-models').innerText) && !/last 30 days/.test($('#h-mix').innerText));
    check('the Models box keeps its size when the day changes', $('#u-models .mbox').offsetHeight === boxH && boxH > 150);
    over(bars()[2]); await wait(150);
    check('a selected day stays while hovering other bars', !!$('[data-act="unpin"]'));
    $('.chart .hit[tabindex="0"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })); await wait(250);
    check('arrow keys move the selection', !!$('[data-act="unpin"]'));
    await click('[data-act="unpin"]');
    check('the chip clears the selection', !$('[data-act="unpin"]') && /last 30 days/.test($('#h-models').innerText));
    const today = bars()[bars().length - 1];
    today.dispatchEvent(new MouseEvent('click', { bubbles: true })); await wait(250);
    check('today has no per-model split yet and says so', /after the day ends/.test($('#u-models').innerText));
    await click('[data-act="unpin"]');
    check('Token mix and Activity start closed', $('[data-act="toggle"][data-val="mix"]').getAttribute('aria-expanded') === 'false' && !$('#b-mix') && !$('.heat'));
    check('a closed section still shows a one-line summary', /cache hit/.test($('#u-mix').innerText) && /in total/.test($('#heat-ro').innerText));
    await click('[data-act="toggle"][data-val="mix"]');
    check('the arrow opens Token mix', $('[data-act="toggle"][data-val="mix"]').getAttribute('aria-expanded') === 'true' && /Cached prompt/.test($('#b-mix').innerText));
    await click('[data-act="toggle"][data-val="heat"]');
    window.orca.emit('report.changed', { at: Date.now() }); await wait(900);
    check('open sections stay open after a refresh', !!$('#b-mix') && !!$('.heat'));
    check('the open state is remembered for next time', (JSON.parse(localStorage.getItem('openrouter-usage:prefs') || '{}').open || {}).heat === true);
    const cells = [...document.querySelectorAll('.heat .cell')];
    check('the heatmap covers 26 weeks', cells.length === 182);
    const old = cells[cells.length - 45];
    old.dispatchEvent(new MouseEvent('click', { bubbles: true })); await wait(1200);
    check('a heatmap day outside the range widens it and selects the day', $('[data-act="range"][data-val="all"]').getAttribute('aria-checked') === 'true' && !!$('[data-act="unpin"]') && !!$('.heat .cell.pinned'));
    const warns = () => document.querySelectorAll('.attn').length;
    const n = warns();
    await click('[data-act="dismiss-warn"]');
    check('a warning closes with its X', n > 0 && warns() === n - 1);
    window.orca.emit('report.changed', { at: Date.now() }); await wait(900);
    check('a closed warning stays closed after a refresh', warns() === n - 1);
    check('warnings have no links', ![...document.querySelectorAll('.attn')].some((w) => w.querySelector('a, [data-act="tab"]')));
  `))
  report(drive('dark,tab=keys', `
    localStorage.clear();
    await click('[data-act="krange"][data-val="30d"]');
    const total = () => $('#h-keys').closest('section').querySelector('.readout .v').innerText;
    const t30 = total();
    await click('[data-act="krange"][data-val="7d"]');
    check('Keys has its own range switch', /last 7 days/.test($('#h-keys').innerText) && total() !== t30);
    await click('[data-act="krange"][data-val="all"]');
    check('All shows lifetime key spend', /all time/.test($('#h-keys').innerText));
    await click('[data-act="tab"][data-val="usage"]');
    await click('[data-act="range"][data-val="30d"]'); await wait(500);
    await click('[data-act="tab"][data-val="keys"]');
    check('the Keys range is kept apart from Usage', /all time/.test($('#h-keys').innerText));
    await click('[data-act="tab"][data-val="usage"]');
    check('and Usage keeps its own range', $('[data-act="range"][data-val="30d"]').getAttribute('aria-checked') === 'true');
    await click('[data-act="tab"][data-val="keys"]');
    await click('[data-act="key"]');
    const d = $('.mdetail');
    check('clicking a key opens its details inline', !!d && /All time/.test(d.innerText) && /This month/.test(d.innerText) && /Last used/.test(d.innerText));
    await click('[data-act="key"][aria-expanded="true"]');
    check('clicking it again closes them', !$('.mdetail'));
    check('keys under 1% of spend start hidden behind a button', /Show 2 small keys/.test(txt()) && !/ci-bot/.test($('#h-keys').closest('section').querySelector('.klist2').innerText));
    await click('[data-act="small-keys"]');
    check('the button shows them, faded', document.querySelectorAll('.kitem.faded').length === 2 && /ci-bot/.test(txt()) && /Hide 2 small keys/.test(txt()));
    check('keys that need attention are never hidden', /n8n automations/.test(txt()) && /prod-api/.test(txt()));
    check('inactive keys start folded away', $('[data-act="toggle"][data-val="inactive"]').getAttribute('aria-expanded') === 'false' && !$('#b-inactive'));
    await click('[data-act="toggle"][data-val="inactive"]');
    check('the arrow shows inactive keys', /Disabled/.test($('#b-inactive').innerText) && /Expired/.test($('#b-inactive').innerText));
  `))
  report(drive('dark,longhistory', `
    localStorage.clear();
    await click('[data-act="range"][data-val="all"]'); await wait(1200);
    const bars = [...document.querySelectorAll('.chart .hit')];
    check('a 93+ day All range draws one bar per week', bars.length > 10 && bars.length < 40);
    check('those bars are labelled as weeks', bars.length > 0 && /^Week of /.test(bars[0].getAttribute('aria-label')));
    check('the weekly bars cover the whole history', bars.length < 93);
  `))
  report(drive('dark,many', `
    localStorage.clear();
    await click('[data-act="range"][data-val="30d"]'); await wait(600);
    const box = $('#u-models .mbox');
    check('every model is listed (13), inside a box that scrolls', document.querySelectorAll('[data-act="model"]').length === 13 && box.scrollHeight > box.clientHeight);
    check('the page has no visible scrollbar', getComputedStyle(document.documentElement).scrollbarWidth === 'none');
    box.scrollTop = 120;
    window.orca.emit('report.changed', { at: Date.now() }); await wait(900);
    check('the Models box keeps its scroll position across a refresh', $('#u-models .mbox').scrollTop > 60);
  `))
  report(drive('dark,setup', `
    const input = $('#mgmt');
    check('setup shows the key form', !!input);
    input.value = 'bad'; await click('[data-act="save-keys"]'); await wait(600);
    check('a rejected key shows its error and stays on setup', !!$('#mgmt') && /rejected|not|invalid|Enter|error/i.test(txt()));
    $('#mgmt').value = 'sk-or-v1-good'; await click('[data-act="save-keys"]'); await wait(1500);
    check('a verified key leads to the dashboard', !!$('[data-act="tab"][data-val="usage"]'));
  `))
  report(drive('dark', `
    let offered = null;
    window.orca.files = { async saveAs(options) { offered = options; return { status: 'saved' }; } };
    const exp = async (kind) => { await click('[data-act="menu"]'); await click('[data-act="export"][data-val="' + kind + '"]'); await wait(700); };
    await exp('daily');
    check('the ⋯ menu exports a daily CSV through the save dialog', offered && /daily/.test(offered.suggestedName) && /spend_usd/.test(offered.data));
    check('a saved CSV reports success', /CSV saved/.test(txt()));
    await exp('models');
    check('the menu can export models', offered && /models/.test(offered.suggestedName));
    window.orca.files.saveAs = async () => ({ status: 'cancelled' });
    await exp('keys');
    check('cancelling the save dialog is not reported as success', /Export cancelled/.test(txt()) && !/CSV saved/.test(txt()));
    window.orca.files.saveAs = async () => { throw new Error('disk unavailable'); };
    await exp('daily');
    check('a save error is visible and exporting can be retried', /Export failed: disk unavailable/.test(txt()) && !$('[data-act="menu"]').disabled);
    await click('[data-act="menu"]');
    document.body.click(); await wait(250);
    check('clicking elsewhere closes the menu', !$('.menu'));
    document.documentElement.style.setProperty('--orca-font-sans', 'monospace');
    check('the panel follows Orca font preferences', getComputedStyle(document.body).fontFamily.includes('monospace'));
  `))
  report(drive('dark', `
    const quiet = { purple: '124,108,242', gold: '201,133,0', teal: '20,184,166', rose: '236,72,153', graphite: '148,163,184' };
    const bold = { purple: '167,139,250', gold: '251,191,36', teal: '45,212,191', rose: '244,114,182', graphite: '148,163,184' };
    const el = () => $('.banner');
    for (const theme of ['dark', 'light']) {
      document.documentElement.classList.toggle('light', theme === 'light');
      const seen = new Set();
      for (const c of Object.keys(quiet)) {
        for (const vivid of [false, true]) {
          el().className = 'banner c-' + c + (vivid ? ' vivid' : '');
          const bg = getComputedStyle(el()).backgroundImage.replace(/\\s+/g, '');
          check('the ' + c + ' banner paints its ' + (vivid ? 'vivid' : 'quiet') + ' gradient in ' + theme, /gradient/.test(bg) && bg.includes(vivid ? bold[c] : quiet[c]));
          if (!vivid) seen.add(bg);
        }
      }
      check('every colour paints a different quiet banner in ' + theme, seen.size === 5);
    }
    document.documentElement.classList.remove('light');
    el().className = 'banner c-teal vivid';
    check('a vivid banner turns its text and orca white', getComputedStyle(el()).color === 'rgb(255, 255, 255)' && getComputedStyle(el().querySelector('.bn-orca')).color === 'rgb(255, 255, 255)');
  `))
  report(drive('dark,tab=settings', `
    check('both provider rows use their service icons', document.querySelectorAll('.conn.prov .prov-av svg').length === 2);
    check('settings is selected on the banner', $('.banner [aria-label="Settings"]').getAttribute('aria-pressed') === 'true');
    let connTests = 0;
    const origRequest = window.orca.plugin.request.bind(window.orca.plugin);
    window.orca.plugin.request = (name, input) => { if (name === 'connection.test') connTests++; return origRequest(name, input); };
    $('[data-act="conn-test"]').click();
    $('[data-act="conn-test"]').click();
    await wait(900);
    check('double-clicking Test connection sends one request', connTests === 1);
    await click('[data-act="tab"][data-val="usage"]');
    check('without a DeepSeek key there is no DeepSeek card', !$('#h-ds') && !/DeepSeek/.test($('.warns') ? $('.warns').innerText : ''));
    await click('[data-act="tab"][data-val="settings"]');
    check('Settings offers DeepSeek as optional', /DeepSeek/.test(txt()) && /Not connected/.test(txt()) && /Optional\./.test(txt()));
    await click('[data-act="ds-add"]');
    $('#ds-key').value = 'bad'; await click('[data-act="ds-save"]'); await wait(600);
    check('a rejected DeepSeek key shows its error', /DeepSeek rejected this key/.test(txt()) && !!$('#ds-key'));
    $('#ds-key').value = 'sk-good-deepseek-key'; await click('[data-act="ds-save"]'); await wait(900);
    check('a saved DeepSeek key is shown by name, not by key', /Connected to DeepSeek/.test(txt()) && !/sk-good-deepseek-key/.test(txt()) && /Connected/.test(txt()));
    await click('[data-act="ds-test"]'); await wait(700);
    check('DeepSeek has its own Test connection', /balance updated/.test(txt()));
    await click('[data-act="tab"][data-val="usage"]');
    check('and its balance card appears on Usage, open, with a summary', !!$('#h-ds') && /\\$12.50 left/.test($('#h-ds').closest('section').innerText) && !!$('#b-ds') && /Spent today/.test($('#b-ds').innerText) && /Days left/.test($('#b-ds').innerText));
    check('with a balance line and a visible explanation', !!$('#b-ds .ds-spark') && /only shares your balance/.test($('#b-ds').innerText));
    check('the banner adds both accounts up and Today lists each account', /all accounts/.test($('.banner').innerText) && document.querySelectorAll('.acct').length === 2 && /OpenRouter/.test($('.accts').innerText) && /DeepSeek/.test($('.accts').innerText) && !$('.dshint'));
    check('the card is called DeepSeek Stats, with estimates and what DeepSeek reports kept apart', /DeepSeek Stats/.test($('#h-ds').innerText) && /From DeepSeek/.test($('#b-ds').innerText) && /Worked out here/.test($('#b-ds').innerText) && !!$('#b-ds .ds-bars') && !!$('.ucard.ds'));
    await click('[data-act="toggle"][data-val="ds"]');
    check('its arrow folds the card and brings it back', !$('#b-ds'));
    await click('[data-act="toggle"][data-val="ds"]');
    await click('[data-act="menu"]');
    check('the menu offers to top up each account', /Add OpenRouter credits/.test($('.menu').innerText) && /Top up DeepSeek/.test($('.menu').innerText));
    await click('[data-act="menu"]');
    await click('[data-act="tab"][data-val="settings"]');
    await click('[data-act="ds-remove"]');
    check('removing the DeepSeek key asks first', !!$('[data-act="ds-remove-yes"]'));
    check('both accounts use disconnect language', $('[data-act="disconnect-ask"]').textContent === 'Disconnect' && $('[data-act="ds-remove-yes"]').textContent === 'Disconnect');
    await click('[data-act="ds-remove-yes"]'); await wait(600);
    await click('[data-act="tab"][data-val="usage"]');
    check('removing it hides the card again', !$('#h-ds'));
    await click('[data-act="tab"][data-val="settings"]');
    const top = () => $('.banner[aria-label="Credits left"]').className;
    const preview = () => document.querySelectorAll('.bn-preview');
    check('Settings shows exactly one banner preview', preview().length === 1 && preview()[0].getAttribute('aria-hidden') === 'true' && !preview()[0].querySelector('[data-fk]'));
    check('the banner starts purple and quiet', /\\bc-purple\\b/.test(top()) && !/\\bvivid\\b/.test(top()));
    const colour = $('[data-set="bannerColor"]');
    colour.value = 'gold'; colour.dispatchEvent(new Event('change', { bubbles: true })); await wait(150);
    check('picking a colour restyles the banner and its preview at once', /\\bc-gold\\b/.test(top()) && /\\bc-gold\\b/.test(preview()[0].className));
    $('[data-set="bannerVivid"]').click(); await wait(150);
    check('the Vivid switch makes both vivid', /\\bvivid\\b/.test(top()) && /\\bvivid\\b/.test(preview()[0].className));
    await wait(700);
    window.orca.emit('report.changed', { at: Date.now() }); await wait(900);
    check('the banner choice is saved, not just shown', /\\bc-gold\\b/.test(top()) && /\\bvivid\\b/.test(top()));
    const c2 = $('[data-set="bannerColor"]'); c2.value = 'purple'; c2.dispatchEvent(new Event('change', { bubbles: true })); await wait(700);
    $('[data-set="bannerVivid"]').click(); await wait(700);
    const budget = $('[data-set="monthlyBudgetUsd"]');
    check('Settings has an optional monthly budget', !!budget && +budget.value === 0);
    if (budget) {
      budget.value = '100'; budget.dispatchEvent(new Event('change', { bubbles: true })); await wait(900);
      await click('[data-act="tab"][data-val="usage"]'); await wait(800);
      check('saving a monthly budget shows progress on Usage', !!$('[aria-label="Monthly budget used"]') && /Budget \\$100.00/.test(txt()));
      await click('[data-act="tab"][data-val="settings"]'); await wait(500);
      const input = $('[data-set="monthlyBudgetUsd"]');
      input.value = '0'; input.dispatchEvent(new Event('change', { bubbles: true })); await wait(900);
      await click('[data-act="tab"][data-val="usage"]'); await wait(800);
      check('setting the monthly budget to zero hides progress', !$('[aria-label="Monthly budget used"]'));
    }
  `))
  report(drive('dark', `
    localStorage.clear();
    check('Usage offers DeepSeek once, with the form one click away', !!$('.dshint') && !$('#ds-key'));
    await click('[data-act="ds-hint-open"]');
    check('Add key opens the key form inside the hint', !!$('.dshint #ds-key'));
    $('#ds-key').value = 'bad'; await click('[data-act="ds-save"]'); await wait(700);
    check('a rejected key keeps the form open with its reason', !!$('.dshint #ds-key') && /rejected/.test($('.dshint').innerText));
    $('#ds-key').value = 'sk-good-deepseek-key'; await click('[data-act="ds-save"]'); await wait(1200);
    check('a good key replaces the hint with the DeepSeek card, no trip to Settings', !$('.dshint') && !!$('#b-ds') && /all accounts/.test($('.banner').innerText));
  `))
  report(drive('dark', `
    localStorage.clear();
    await click('[data-act="ds-hint-dismiss"]');
    check('Not now hides the hint', !$('.dshint'));
    check('and Settings still offers the key', await (async () => { await click('[data-act="tab"][data-val="settings"]'); return !!$('[data-act="ds-add"]'); })());
  `))
  report(drive('dark,tab=keys,agents', `
    localStorage.clear(); await wait(1500);
    check('Keys groups spend by agent', !!$('.abar') && /Claude Code/.test($('.alist').innerText) && /Not labelled/.test($('.alist').innerText));
    const row = [...document.querySelectorAll('.kitem')].find((li) => /laptop-cli/.test(li.innerText));
    check('a labelled key shows its agent', /Codex/.test(row.querySelector('.kmeta').innerText));
    row.querySelector('[data-act="key"]').click(); await wait(150);
    const inp = document.querySelector('[data-agent]');
    check('a key opens with a Used by field holding its label', !!inp && inp.value === 'Codex');
    inp.value = 'Cursor'; inp.dispatchEvent(new Event('change', { bubbles: true })); await wait(700);
    check('changing it moves the key to the new agent', /Cursor/.test($('.alist').innerText) && !/Codex/.test($('.alist').innerText));
    const inp2 = document.querySelector('[data-agent]');
    inp2.value = ''; inp2.dispatchEvent(new Event('change', { bubbles: true })); await wait(700);
    check('clearing it makes the key unlabelled again', !/Cursor/.test($('.alist').innerText));
  `))
} catch (e) {
  fail(`behaviour run: ${e.message}`)
}

// ---- 5. listing images meet Orca's limits ----
section('Listing images')
{
  const manifest = JSON.parse(readFileSync(join(root, 'orca-plugin.json'), 'utf8'))
  const png = (p) => {
    const b = readFileSync(join(root, p))
    return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), kb: statSync(join(root, p)).size / 1024 }
  }
  const check = (label, p, { minW, minH, maxKB, square }) => {
    if (!p || !existsSync(join(root, p))) return fail(`${label}: file missing (${p})`)
    const { w, h, kb } = png(p)
    const bad = [w < minW || h < minH ? `${w}x${h} is below ${minW}x${minH}` : '', square && w !== h ? 'not square' : '', kb > maxKB ? `${Math.round(kb)} KB over ${maxKB} KB` : ''].filter(Boolean)
    bad.length ? fail(`${label}: ${bad.join('; ')}`) : pass(`${label}: ${w}x${h}, ${Math.round(kb)} KB`)
  }
  check('icon', manifest.icon, { minW: 128, minH: 128, maxKB: 256, square: true })
  check('cover', manifest.cover?.path, { minW: 800, minH: 500, maxKB: 1024 })
  let total = 0
  for (const s of manifest.screenshots ?? []) {
    check(`screenshot ${s.path}`, s.path, { minW: 1280, minH: 800, maxKB: 1536 })
    if (existsSync(join(root, s.path))) total += png(s.path).kb
    if (!s.alt) fail(`screenshot ${s.path}: alt text is required`)
  }
  ;(manifest.screenshots ?? []).length <= 6 ? pass('at most 6 screenshots') : fail('more than 6 screenshots')
  total <= 8192 ? pass(`screenshots total ${Math.round(total)} KB`) : fail('screenshots exceed 8 MB')
}

// ---- 6. metadata repeated by hand elsewhere stays in sync ----
section('Manifest consistency')
{
  const manifest = JSON.parse(readFileSync(join(root, 'orca-plugin.json'), 'utf8'))

  // Version: the manifest is the release source of truth, the changelog must announce the same one.
  const topVersion = readFileSync(join(root, 'CHANGELOG.md'), 'utf8').match(/^##\s+v?(\d+\.\d+\.\d+)\s*$/m)?.[1]
  manifest.version === topVersion
    ? pass(`version ${manifest.version} matches the CHANGELOG`)
    : fail(`version ${manifest.version} does not match the CHANGELOG's top heading (${topVersion ?? 'none'})`)

  // Panel icon: generated by scripts/media/panel-icon.mjs, so hand-editing the manifest path lets it drift.
  const iconPath = (manifest.contributes?.panels ?? []).find((p) => p.id === 'usage')?.icon?.path
  const gen = spawnSync(process.execPath, [join(root, 'scripts/media/panel-icon.mjs')], { encoding: 'utf8' })
  const generated = gen.status === 0 ? (gen.stdout ?? '').trim() : ''
  if (!generated) fail(`panel-icon.mjs produced no path (${(gen.stderr ?? '').trim().split('\n')[0] || `exit ${gen.status}`})`)
  else if (generated === iconPath) pass('panel icon matches scripts/media/panel-icon.mjs')
  else fail('panel icon differs from scripts/media/panel-icon.mjs: run it and paste the output into orca-plugin.json')

  // README: every local image it displays must still exist (renames and deletions leave broken listings).
  const readme = readFileSync(join(root, 'README.md'), 'utf8')
  const refs = [
    ...[...readme.matchAll(/<img\b[^>]*\bsrc="([^"]+)"/gi)].map((m) => m[1]),
    ...[...readme.matchAll(/!\[[^\]]*\]\(([^)\s]+)/g)].map((m) => m[1]),
  ].filter((p) => !/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(p))
  const missing = refs.filter((p) => {
    try {
      return !existsSync(join(root, decodeURIComponent(p)))
    } catch {
      return true
    }
  })
  if (!refs.length) fail('README shows no local images')
  else if (missing.length) fail(`README image refs missing: ${missing.join(', ')}`)
  else pass(`README images exist (${refs.length})`)
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed')
process.exit(failures ? 1 : 0)
