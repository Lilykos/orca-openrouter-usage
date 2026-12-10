#!/bin/sh
# Regenerates images/*.png from scripts/media/*.html with headless Chrome. Run from the repo root.
#
# The panel icon is generated too: `node scripts/media/panel-icon.mjs` prints the SVG path for
# orca-plugin.json's contributes.panels[usage].icon.path. The logo lives in three places and they change
# together: images/logo.svg (README), the inline copy in icon.html (-> images/icon.png) and the BODY
# path in panel-icon.mjs. The guard below stops the run if the manifest was not updated.
#
# images/social-preview.png is presumed to be the GitHub social card source (uploaded in the
# repository's settings, not referenced by the manifest or README — unverifiable from the repo
# alone, so keep rather than delete); keep it in step with the cover.
CH="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
shot() { "$CH" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 --virtual-time-budget=8000 "$@" >/dev/null 2>&1; }
ICON="$(node scripts/media/panel-icon.mjs)" || exit 1
grep -qF "$ICON" orca-plugin.json || { echo "panel icon drift: run scripts/media/panel-icon.mjs and paste its output into orca-plugin.json" >&2; exit 1; }
R="file://$PWD/scripts/media"
shot --window-size=1600,1000 --screenshot=images/cover.png "$R/cover.html"
# Presumed GitHub social card, uploaded server-side; no manifest or README entry.
shot --window-size=1280,640 --screenshot=images/social-preview.png "$R/social.html"
shot --default-background-color=00000000 --window-size=256,256 --screenshot=images/icon.png "$R/icon.html"
shot --window-size=1600,1000 --screenshot=images/screenshot-overview.png "$R/shot.html?t=Credits%2C%20budget%20and%20warnings&c=Your%20credits%20in%20the%20colour%20you%20pick%2C%20closable%20warnings%2C%20and%20today%20and%20this%20month%20against%20your%20budget.&h=dark,banner=gold,vivid,budget,nohint"
shot --window-size=1600,1000 --screenshot=images/screenshot-models.png "$R/shot.html?t=A%20day%2C%20its%20models%2C%20its%20tokens&c=Click%20a%20bar%20or%20a%20heatmap%20day%20and%20Models%20and%20Token%20mix%20switch%20to%20that%20day.&h=dark,open,pin=3,scroll=h-spend,nohint"
shot --window-size=1600,1000 --screenshot=images/screenshot-ledger.png "$R/shot.html?t=Token%20mix%20and%2026%20weeks%20of%20activity&c=Cache%20hits%2C%20prompt%20to%20output%20and%20reasoning%20as%20four%20numbers%2C%20over%20a%20calendar%20of%20every%20day%20you%20used.&h=dark,open,scroll=h-mix,nohint"
shot --window-size=1600,1000 --screenshot=images/screenshot-keys.png "$R/shot.html?t=Every%20key%2C%20and%20the%20agent%20behind%20it&c=Spend%20per%20key%20and%20per%20agent%20for%207%20days%2C%2030%20days%20or%20all%20time%2C%20with%20limit%20meters%20and%20only%20the%20badges%20that%20matter.&h=light,tab=keys,agents"
shot --window-size=1600,1000 --screenshot=images/screenshot-deepseek.png "$R/shot.html?t=OpenRouter%20and%20DeepSeek%20side%20by%20side&c=Add%20a%20DeepSeek%20key%20and%20the%20banner%20adds%20the%20balances%20up%2C%20Today%20lists%20each%20account%2C%20and%20DeepSeek%20Stats%20tracks%20spend%2C%20days%20left%20and%20top-ups.&h=light,deepseek,open"
shot --window-size=1600,1000 --screenshot=images/screenshot-settings.png "$R/shot.html?t=Two%20accounts%2C%20your%20rules&c=Both%20accounts%20in%20one%20place%2C%20banner%20colour%20with%20a%20live%20preview%2C%20alerts%2C%20budgets%2C%20the%20status%20bar%20and%20data%20options.&h=light,tab=settings,banner=teal,vivid,deepseek"
