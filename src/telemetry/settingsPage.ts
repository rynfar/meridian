/**
 * SDK Features settings page — per-adapter toggle UI.
 * Same dark theme as the telemetry dashboard. No framework, no CDN.
 */

import { profileBarCss, profileBarHtml, profileBarJs, themeCss } from "./profileBar"
import { envOverrideText, settingRowHtml } from "./settingRow"

export const settingsPageHtml = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Meridian — SDK Features</title>
<link rel="icon" type="image/svg+xml" href="/telemetry/icon.svg">
<style>
  ${themeCss}
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;
         color: var(--text); padding: 0; line-height: 1.5; }
  ${profileBarCss}
  .container { max-width: 900px; margin: 0 auto; padding: 24px; }
  h1 { font-size: 20px; font-weight: 600; margin-bottom: 4px; }
  .subtitle { color: var(--muted); font-size: 13px; margin-bottom: 24px; }
  .nav { display: flex; gap: 16px; margin-bottom: 24px; font-size: 13px; }
  .nav a { color: var(--muted); text-decoration: none; }
  .nav a:hover { color: var(--accent); }
  .nav a.active { color: var(--accent); }

  /* Harness tabs — dashboard.ts's tab rules, kept identical on purpose; wraps
     because there are more harnesses than the dashboard's three panels. */
  .tabs { display: flex; flex-wrap: wrap; gap: 0; margin-bottom: 20px; border-bottom: 1px solid var(--border); }
  .tab { padding: 10px 20px; font-size: 13px; font-weight: 500; color: var(--muted); cursor: pointer;
         border-bottom: 2px solid transparent; margin-bottom: -1px; transition: color 0.15s, border-color 0.15s;
         user-select: none; }
  .tab:hover { color: var(--text); }
  .tab.active { color: var(--accent); border-bottom-color: var(--accent); }
  .tab-dot { display: inline-block; width: 5px; height: 5px; border-radius: 50%; margin-left: 7px;
             vertical-align: middle; background: var(--green); }

  .adapter-card {
    background: var(--surface); border: 1px solid var(--border); border-radius: 8px;
    padding: 20px; margin-bottom: 16px;
  }
  .adapter-header {
    display: flex; align-items: center; justify-content: space-between;
    margin-bottom: 16px;
  }
  .adapter-name { font-size: 16px; font-weight: 600; }
  .adapter-badge {
    font-size: 10px; padding: 2px 8px; border-radius: 10px;
    text-transform: uppercase; letter-spacing: 0.5px;
  }
  .badge-active { background: rgba(63, 185, 80, 0.15); color: var(--green); }
  .badge-inactive { background: rgba(139, 148, 158, 0.15); color: var(--muted); }

  /* Every setting is one .setting-row (settingRow.ts): label and control on
     the header line, the description below at the row's full width, status
     and env-override lines under that. A description beside a control lost
     the row to whichever was wider - a select sized to its longest option
     left the text one word per line. On a narrow screen the control wraps
     under the label, never the description beside it. */
  .setting-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(360px, 100%), 1fr)); gap: 10px; }
  .setting-stack { display: flex; flex-direction: column; gap: 10px; }
  /* Wide layout: one row across the whole window puts a toggle a thousand
     pixels from its label, so rows keep a readable width and add columns,
     each wide enough for a long select beside its label. The pricing table
     sizes to its columns for the same reason. */
  html[data-layout="wide"] .setting-grid { grid-template-columns: repeat(auto-fill, minmax(min(560px, 100%), 1fr)); }
  html[data-layout="wide"] .pricing-table { width: auto; }

  .setting-row {
    padding: 10px 14px; border-radius: 6px; min-width: 0;
    background: var(--bg); border: 1px solid var(--border);
  }
  .setting-head { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 12px; }
  .setting-label { font-size: 13px; font-weight: 500; }
  .setting-control {
    display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 6px 8px;
    margin-left: auto; min-width: 0; max-width: 100%;
  }
  .setting-control > * { max-width: 100%; }
  .setting-unit { color: var(--muted); font-size: 12px; }
  .setting-desc { font-size: 12px; color: var(--muted); margin-top: 4px; }
  .setting-status { font-size: 12px; color: var(--muted); margin-top: 4px; overflow-wrap: anywhere; }
  .setting-env { font-size: 12px; color: var(--yellow); margin-top: 4px; overflow-wrap: anywhere; }
  .setting-input {
    background: var(--surface); color: var(--text); border: 1px solid var(--border);
    border-radius: 6px; padding: 5px 10px; font-size: 12px;
  }

  /* Toggle switch */
  .toggle { position: relative; width: 36px; height: 20px; flex-shrink: 0; }
  .toggle input { opacity: 0; width: 0; height: 0; }
  .toggle-track {
    position: absolute; cursor: pointer; top: 0; left: 0; right: 0; bottom: 0;
    background: var(--border); border-radius: 10px; transition: background 0.2s;
  }
  .toggle-track::after {
    content: ""; position: absolute; height: 14px; width: 14px;
    left: 3px; bottom: 3px; background: var(--muted); border-radius: 50%;
    transition: transform 0.2s, background 0.2s;
  }
  .toggle input:checked + .toggle-track { background: var(--accent); }
  .toggle input:checked + .toggle-track::after {
    transform: translateX(16px); background: var(--text);
  }

  /* Select dropdown */
  .feature-select {
    background: var(--surface); color: var(--text); border: 1px solid var(--border);
    border-radius: 6px; padding: 4px 8px; font-size: 12px; cursor: pointer;
    min-width: 0; max-width: 100%;
  }

  .save-indicator {
    position: fixed; bottom: 24px; right: 24px;
    background: var(--green); color: #000; padding: 8px 16px;
    border-radius: 6px; font-size: 13px; font-weight: 500;
    opacity: 0; transition: opacity 0.3s; pointer-events: none;
  }
  .save-indicator.visible { opacity: 1; }

  .reset-btn {
    background: none; border: 1px solid var(--border); color: var(--muted);
    border-radius: 6px; padding: 4px 12px; font-size: 11px; cursor: pointer;
  }
  .reset-btn:hover { border-color: var(--red); color: var(--red); }

  /* Model pricing. Four rate inputs cannot shrink to a phone viewport, so
     the table scrolls inside its card instead of the page, and a model id
     stays on one line rather than breaking into a column of fragments.
     A rate is a few digits ($/Mtok such as 123.45), so its input is sized
     to that; the spinner, useless at a 0.01 step, would cover the digits. */
  .pricing-scroll { overflow-x: auto; scrollbar-width: thin; scrollbar-color: var(--border) transparent; }
  .pricing-table { width: 100%; border-collapse: collapse; font-size: 12px; }
  .pricing-table th { text-align: left; padding: 8px 10px; color: var(--muted); font-weight: 500;
    font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px; border-bottom: 1px solid var(--border); }
  .pricing-table td { padding: 6px 10px; border-bottom: 1px solid var(--border); }
  .pricing-table tr:last-child td { border-bottom: none; }
  .pricing-model { font-family: 'SF Mono', SFMono-Regular, Consolas, monospace; font-size: 12px; white-space: nowrap; }
  .pricing-input { background: var(--bg); color: var(--text); border: 1px solid var(--border);
    border-radius: 6px; padding: 4px 8px; font-size: 12px; width: 84px; text-align: right;
    font-variant-numeric: tabular-nums; }
  .pricing-table .pricing-input { width: calc(7ch + 18px); -moz-appearance: textfield; appearance: textfield; }
  .pricing-table .pricing-input::-webkit-inner-spin-button,
  .pricing-table .pricing-input::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
  .pricing-input:focus { border-color: var(--accent); outline: none; }
  .pricing-badge { font-size: 10px; padding: 2px 8px; border-radius: 10px;
    text-transform: uppercase; letter-spacing: 0.5px; white-space: nowrap; }
  .badge-override { background: rgba(210, 153, 34, 0.15); color: var(--yellow); }
  .badge-builtin { background: rgba(139, 148, 158, 0.15); color: var(--muted); }
  .pricing-add { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-top: 14px;
    padding-top: 14px; border-top: 1px solid var(--border); }
  .pricing-add input[type="text"] { width: 240px; text-align: left; }
  .add-btn { background: var(--accent); border: none; color: #fff; border-radius: 6px;
    padding: 5px 14px; font-size: 12px; font-weight: 500; cursor: pointer; }
  .pricing-note { font-size: 11px; color: var(--muted); margin-top: 12px; line-height: 1.6; }
  /* An executable path is one long unbroken string; on a phone it would widen
     the whole page rather than wrap. */
  #claude-exe-card code { overflow-wrap: anywhere; }
</style>
</head>
<body>
${profileBarHtml}
<div class="container">
  <h1>Routing</h1>
  <p class="subtitle" style="max-width:720px;line-height:1.6">
    How unpinned requests choose an account. <strong style="color:var(--text)">Active</strong> uses the manually
    selected profile. <strong style="color:var(--text)">Sticky</strong> distributes sessions across profiles evenly
    (cache-affine). <strong style="color:var(--text)">Priority</strong> drains the pool in order — highest first —
    and fails over per request when an account runs out; conversations keep their account, and new sessions
    return to the preferred account after its window resets.
    <strong style="color:var(--text)">Active+priority</strong> keeps you in charge - every request goes to the
    profile you selected - but the moment that account is refused, the request is re-sent to the next healthy
    account in the pool order and answered from there, so the client never sees the error. Switching the active
    profile moves running conversations too, which is the difference from priority. It reuses the same pool
    order below; the active profile always goes first, wherever it sits in that list.
    An explicit <code>x-meridian-profile</code> header
    always overrides. Changes apply to the next request — no restart needed.
  </p>
  <div class="adapter-card" id="routing-card">
    <div id="routing-body">Loading…</div>
  </div>

  <h1 style="margin-top:40px">SDK Features <span style="font-size:11px;padding:2px 8px;border-radius:10px;background:rgba(210,153,34,0.15);color:var(--yellow);vertical-align:middle;margin-left:8px">Experimental</span></h1>
  <p class="subtitle" style="max-width:720px;line-height:1.6">
    Choose SDK features for each connected agent. In passthrough, tools and project instructions come from the client;
    Meridian does not load proxy-host CLAUDE.md, hooks, or MCP integrations. SDK-owned tool execution can use the host
    instruction sources selected below. Memory and dreaming remain separate opt-ins.<br><br>
    <strong style="color:var(--text)">System prompts:</strong> For these features to work correctly, both the Claude Code prompt and your client prompt
    should be enabled. When both are active, they are appended together — Claude Code's base instructions come first,
    followed by your agent's specific instructions.
  </p>

  <div class="tabs" id="adapterTabs"></div>
  <div id="adapters"></div>

  <div id="chatgpt-section" hidden>
    <h1 style="margin-top:40px">ChatGPT</h1>
    <p class="subtitle" style="max-width:720px;line-height:1.6">
      GPT models are served from your ChatGPT subscription as a pass-through: Meridian adds no prompt and runs no
      request plugins on them, and the SDK features above do not apply. These settings act only on the response
      and on retries. Changes apply to the next request.
    </p>
    <div class="adapter-card">
      <div class="adapter-header">
        <span class="adapter-name">ChatGPT gateway</span>
        <button class="reset-btn" onclick="resetChatGpt()">Reset</button>
      </div>
      <div class="setting-grid" id="chatgpt-grid"></div>
    </div>
  </div>

  <h1 style="margin-top:40px">Model Pricing</h1>
  <p class="subtitle" style="max-width:720px;line-height:1.6">
    Rates used by the telemetry cost estimate, in USD per million tokens. Edit a value to override the
    built-in rate, or add models the built-in table doesn't know about (they show as "no pricing" on the
    dashboard until defined here). Changes apply on the next dashboard refresh.
  </p>
  <div class="adapter-card">
    <div class="pricing-scroll">
      <table class="pricing-table">
        <thead><tr><th>Model</th><th>Input</th><th>Output</th><th>Cache Read</th><th>Cache Write</th><th>Source</th><th></th></tr></thead>
        <tbody id="pricingRows"></tbody>
      </table>
    </div>
    <div class="pricing-add">
      <input type="text" class="pricing-input" id="newModelName" placeholder="model id (e.g. claude-opus-9)">
      <input type="number" class="pricing-input" id="newModelInput" placeholder="input" min="0" step="0.01">
      <input type="number" class="pricing-input" id="newModelOutput" placeholder="output" min="0" step="0.01">
      <input type="number" class="pricing-input" id="newModelCacheRead" placeholder="cache read" min="0" step="0.01">
      <input type="number" class="pricing-input" id="newModelCacheWrite" placeholder="cache write" min="0" step="0.01">
      <button class="add-btn" onclick="addPricingModel()">Add Model</button>
    </div>
    <div class="pricing-note">
      Cache read and cache write are optional; when left blank they default to 0.1x and 1.25x of the
      input rate (the 5-minute cache TTL multipliers). Verify current list prices at
      <a href="https://claude.com/pricing" target="_blank" rel="noreferrer" style="color:var(--accent)">claude.com/pricing</a>
      and <a href="https://developers.openai.com/api/docs/pricing" target="_blank" rel="noreferrer" style="color:var(--accent)">OpenAI pricing</a>.
    </div>
  </div>

  <h1 style="margin-top:40px">Telemetry Storage</h1>
  <p class="subtitle" style="max-width:720px;line-height:1.6">
    What <a href="/telemetry" style="color:var(--accent)">/telemetry</a> remembers, and for how long. By default
    telemetry lives in a fixed-size ring in memory: fast, free, and gone the moment the proxy restarts — which is
    also why a window longer than an hour or so usually shows less than it names. Persisting moves it to SQLite,
    where rows survive a restart and are deleted by age instead of by count.
    <strong style="color:var(--text)">These settings apply on the next start, not to the running proxy.</strong>
    The stores are built once at startup and cannot be swapped out from under requests already in flight.
  </p>
  <div class="adapter-card" id="telemetry-card">
    <div id="telemetry-body">Loading…</div>
  </div>

  <h1 style="margin-top:40px">Transcript Retention</h1>
  <p class="subtitle" style="max-width:720px;line-height:1.6">
    Every request leaves a Claude Code transcript on disk, in the config directory of the profile that served it,
    and Meridian starts Claude Code with its own cleanup switched off, so that directory keeps growing.
    <strong style="color:var(--text)">Off by default.</strong> Set a number of days to turn on Claude Code's own
    cleanup in the processes that serve requests. <strong style="color:var(--yellow)">When on, Claude Code deletes
    all of its files older than that in each profile directory</strong>, not only transcripts: transcripts (including
    conversations Meridian still maps, which then replay from the client's history), file history, plans, tasks,
    uploads, shell snapshots, debug logs and backups. Without profiles that directory is your own
    <code>~/.claude</code>. A profile whose own <code>settings.json</code> sets <code>cleanupPeriodDays</code> keeps
    its value. Changes apply to the next request; no restart needed.
  </p>
  <div class="adapter-card" id="transcripts-card">
    <div id="transcripts-body">Loading…</div>
  </div>

  <h1 style="margin-top:40px">Updates</h1>
  <p class="subtitle" style="max-width:720px;line-height:1.6">
    Meridian is installed and updated by hand, so an instance can sit on an old version for weeks without
    anyone noticing. Switch this on and it asks the npm registry once a day whether a newer version is
    published; the site header then says so, beside the version it is running. The same check covers every
    loaded plugin installed from an npm package, listed below, so turning it on also sends those plugins'
    package names to the registry. Off unless you turn it on —
    nothing contacts the registry until then. The header shows the running version either way.
  </p>
  <div class="adapter-card" id="updates-card">
    <div id="updates-body">Loading…</div>
  </div>

  <h1 style="margin-top:40px">Claude Code Executable</h1>
  <p class="subtitle" style="max-width:720px;line-height:1.6">
    Which Claude Code runs each request. <strong style="color:var(--text)">System</strong> uses the <code>claude</code>
    on your PATH, so an installation newer than Meridian's own copy can serve a model that copy is too old for; Meridian's
    copy is used when there is none. <strong style="color:var(--text)">Bundled</strong> uses the copy Meridian ships with,
    the version its Agent SDK was tested against, and falls back to PATH. <strong style="color:var(--text)">Custom</strong>
    runs the executable at a path you choose. A change applies to the next request without a restart; requests already
    running finish on the executable they started with. <code>MERIDIAN_CLAUDE_PATH</code>, when set, overrides this choice.
  </p>
  <div class="adapter-card" id="claude-exe-card">
    <div id="claude-exe-body">Loading…</div>
  </div>

  <h1 style="margin-top:40px">Site Header</h1>
  <p class="subtitle" style="max-width:720px;line-height:1.6">
    With several Meridian instances open in tabs, they all look the same. Switch this on and the header names
    the machine this one runs on, beside its status. Off unless you turn it on, because the hostname is then
    also reported by <code>/health</code>, which answers without the API key.
  </p>
  <div class="adapter-card" id="header-card">
    <div id="header-body">Loading…</div>
  </div>

  <h1 style="margin-top:40px">Event Hooks</h1>
  <p class="subtitle" style="max-width:720px;line-height:1.6">
    Tell other programs when something happens here. A <strong style="color:var(--text)">webhook</strong> gets each
    event as a JSON <code>POST</code>; a <strong style="color:var(--text)">command</strong> runs through the shell with
    the event as JSON on stdin, never on its command line. Each delivery is tried once, with a 5s (webhook) or 10s
    (command) limit. The command's first line of output is shown below, so it must not print secrets.
    <code>oauth.callback.listening</code> and <code>oauth.callback.closed</code> announce a sign-in redirect listener
    and its public address, <code>&lt;public URL&gt;/callback/&lt;id&gt;</code>: a relay on the browser's machine can
    forward the provider's loopback redirect there, so a sign-in started from another machine finishes by itself.
    No event carries a code, state or token. Changes apply to the next event.
  </p>
  <div class="adapter-card" id="hooks-card">
    <div id="hooks-body">Loading…</div>
  </div>

  <h1 style="margin-top:40px">Layout</h1>
  <p class="subtitle" style="max-width:720px;line-height:1.6">
    How much of the window these pages use. <strong style="color:var(--text)">Contained</strong> keeps every page in
    a centered column, the way Meridian has always looked. <strong style="color:var(--text)">Wide</strong> uses the
    whole window, for a big monitor and many accounts: the home page fits more account cards on each row at about the
    same size, and Profiles lays its larger cards out side by side, two to four to a row depending on the screen.
    Phones get one column either way. The choice is saved on this Meridian, so every browser that opens it sees the same
    layout. Other pages pick it up on their next load; this one switches as soon as you choose.
  </p>
  <div class="adapter-card" id="layout-card">
    <div id="layout-body">Loading…</div>
  </div>
</div>

<div class="save-indicator" id="saveIndicator">Saved</div>

<script>
var envOverrideText = ${envOverrideText.toString()};
var settingRowHtml = ${settingRowHtml.toString()};

// settingRowHtml for a control built as an element, so its listeners stay attached.
function settingRowEl(view, control) {
  const wrap = document.createElement('div');
  wrap.innerHTML = settingRowHtml(Object.assign({}, view, { controlHtml: '' }));
  const row = wrap.firstElementChild;
  if (control) row.querySelector('.setting-control').appendChild(control);
  return row;
}

const FEATURES = [
  { key: 'codeSystemPrompt', label: 'Claude Code Prompt', desc: 'Include the built-in Claude Code system prompt (tool usage rules, safety guidelines, coding best practices)', type: 'toggle' },
  { key: 'clientSystemPrompt', label: 'Client Prompt', desc: 'Include the system prompt sent by the connecting agent (e.g. OpenCode or Crush instructions)', type: 'toggle' },
  { key: 'claudeMd', label: 'CLAUDE.md', desc: 'Load host instruction files for SDK-owned tool execution — Off: none, Project: ./CLAUDE.md, Full: user + project. Passthrough ignores this setting and uses client context.', type: 'select', options: ['off', 'project', 'full'] },
  { key: 'memory', label: 'Memory', desc: 'Read and write memories across sessions', type: 'toggle' },
  { key: 'dreaming', label: 'Auto-Dream', desc: 'Background memory consolidation', type: 'toggle' },
  { key: 'thinking', label: 'Thinking', desc: 'Extended thinking mode', type: 'select', options: ['disabled', 'adaptive', 'enabled'] },
  { key: 'thinkingPassthrough', label: 'Thinking Passthrough', desc: 'Forward thinking blocks to the client', type: 'toggle' },
  { key: 'defaultEffort', label: 'Default Effort', desc: 'Reasoning effort when the request carries none Claude accepts (Zed\\'s openai_compatible provider sends "none"). Empty keeps the model\\'s own depth; a request that sends a valid effort keeps it', type: 'select', options: ['', 'low', 'medium', 'high', 'xhigh', 'max'] },
  { key: 'sharedMemory', label: 'Shared Memory', desc: 'Share memory with Claude Code (~/.claude) instead of isolated storage', type: 'toggle' },
  { key: 'webFetchPreflight', label: 'WebFetch Preflight', desc: 'Check each WebFetch hostname against the Anthropic blocklist before fetching — off keeps hostnames local but fetches any URL unchecked. Only affects Cherry Studio; other adapters never run the SDK\\'s built-in WebFetch', type: 'toggle' },
  { key: 'claudeAiConnectors', label: 'claude.ai Connectors', desc: 'Load the MCP connectors attached to your claude.ai account (Drive, Gmail, Calendar). Off by default; always off in passthrough mode', type: 'toggle' },
  { key: 'maxBudgetUsd', label: 'Max Budget (USD)', desc: 'Per-request cost cap — query aborts if exceeded (0 = disabled)', type: 'number' },
  { key: 'fallbackModel', label: 'Fallback Model', desc: 'Auto-fallback model if primary fails', type: 'select', options: ['', 'sonnet', 'opus', 'haiku', 'sonnet[1m]', 'opus[1m]'] },
  { key: 'sdkDebug', label: 'SDK Debug Logging', desc: 'Enable verbose SDK debug output to proxy stderr', type: 'toggle' },
  { key: 'additionalDirectories', label: 'Additional Directories', desc: 'Comma-separated extra paths Claude can access (monorepo libs, etc.)', type: 'text' },
];

// ChatGPT gateway settings (/settings/api/chatgpt). Rendered only when this
// instance serves ChatGPT; descriptions state the provider's own limits.
const CHATGPT_FEATURES = [
  { key: 'thinkingPassthrough', label: 'Thinking Passthrough', desc: 'Forward ChatGPT reasoning summaries to the client. ChatGPT is secretive about reasoning: it never shows the raw chain of thought, only short reasoning summary headers, and only when the client asks for a summary. Off removes those summaries; the encrypted reasoning the client must send back is always kept', type: 'toggle' },
  { key: 'reasoningSummary', label: 'Reasoning Summary', desc: 'How much reasoning summary ChatGPT is asked for on every request, whatever the client chose. Clients pick a level per model variant, and some send none at all, so ChatGPT returns no summary. Detailed asks for the fullest summary ChatGPT offers. Summaries still reach the client only while Thinking Passthrough is on', type: 'summary' },
  { key: 'maxBudgetUsd', label: 'Max Budget (USD)', desc: 'Per-request cost cap from OpenAI pricing (0 = disabled). Refused before sending when the input alone is over it, stopped mid-stream when the estimate passes it. Hidden reasoning tokens are only counted when the response ends', type: 'number' },
  { key: 'fallbackModel', label: 'Fallback Model', desc: 'Retry once on this ChatGPT model when the requested one fails before any output was sent: a server error, every account rate limited, or the model refused. Never on a sign-in problem', type: 'select' },
  { key: 'creditsPolicy', label: 'Codex Credits', desc: 'When a seat whose plan usage is used up may keep serving on its purchased Codex credits. Credits may be real money: ChatGPT spends them by itself once a seat\u2019s plan runs out, and an account with automatic reload is charged again every time its balance runs low. Meridian cannot see whether reload is on. Seats with plan usage left are never affected', type: 'policy' },
  { key: 'freeSeatOrder', label: 'Free-Plan Seats', desc: 'Where a seat on ChatGPT\u2019s free plan ranks for work no profile is pinned to. It always comes after every paid seat with plan usage left, because a free seat refuses most Codex models, and it does so even when it is the active seat. Ranking it before credits costs nothing, since its usage is free. A turn pinned to it still goes there', type: 'freeseat' },
];
const REASONING_SUMMARY_OPTIONS = [
  { value: 'client', label: 'As the client asks (unchanged)' },
  { value: 'auto', label: 'Auto' },
  { value: 'concise', label: 'Concise' },
  { value: 'detailed', label: 'Detailed' },
];
const FREE_SEAT_ORDER_OPTIONS = [
  { value: 'before-credits', label: 'Before any seat spends credits' },
  { value: 'after-credits', label: 'Only once no seat can use credits' },
];
const CREDITS_POLICY_OPTIONS = [
  { value: 'never', label: 'Never use credits' },
  { value: 'reserve', label: 'Only when no seat has plan usage left' },
  { value: 'immediately', label: 'As soon as the seat\u2019s plan usage is drained' },
];
let chatgptState = null;

// Display names only — NOT the list of adapters to render. The page renders
// whatever /settings/api/features returns, so a new adapter shows up here the
// moment it exists, using its raw name until someone gives it a pretty one.
// A hardcoded list is what hid codex and cherry from this page entirely.
const ADAPTER_LABELS = {
  opencode: 'OpenCode',
  openai: 'OpenAI (/v1/chat/completions)',
  crush: 'Crush',
  forgecode: 'ForgeCode',
  pi: 'Pi',
  droid: 'Droid',
  passthrough: 'LiteLLM / Passthrough',
  codex: 'Codex CLI (/v1/responses)',
  cherry: 'Cherry Studio',
  'claude-code': 'Claude Code',
};

let currentConfig = {};
let selectedAdapter = null;

async function loadConfig() {
  const res = await fetch('/settings/api/features');
  currentConfig = await res.json();
  render();
}

async function saveFeature(adapter, key, value) {
  const patch = {};
  patch[key] = value;
  await fetch('/settings/api/features/' + adapter, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  currentConfig[adapter][key] = value;
  showSaved();
}

async function resetAdapter(adapter) {
  await fetch('/settings/api/features/' + adapter, { method: 'DELETE' });
  await loadConfig();
  showSaved();
}

async function loadChatGpt() {
  const res = await fetch('/settings/api/chatgpt');
  if (!res.ok) return;
  chatgptState = await res.json();
  document.getElementById('chatgpt-section').hidden = !chatgptState.enabled;
  if (chatgptState.enabled) renderChatGpt();
}

function renderChatGpt() {
  const grid = document.getElementById('chatgpt-grid');
  grid.innerHTML = '';
  const features = chatgptState.features;
  for (const feat of CHATGPT_FEATURES) {
    const id = 'chatgpt-' + feat.key;
    const row = settingRowEl({ label: feat.label, desc: feat.desc, forId: id }, null);
    const slot = row.querySelector('.setting-control');
    let control;
    if (feat.type === 'toggle') {
      const toggle = document.createElement('label');
      toggle.className = 'toggle';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = !!features[feat.key];
      input.addEventListener('change', function () { saveChatGpt(feat.key, input.checked); });
      const track = document.createElement('span');
      track.className = 'toggle-track';
      toggle.append(input, track);
      slot.appendChild(toggle);
      control = input;
    } else if (feat.type === 'number') {
      const input = document.createElement('input');
      input.type = 'number';
      input.className = 'feature-select';
      input.style.width = '80px';
      input.style.textAlign = 'right';
      input.min = '0';
      input.step = '0.01';
      input.value = String(features[feat.key] ?? 0);
      input.addEventListener('change', function () { saveChatGpt(feat.key, parseFloat(input.value) || 0); });
      slot.appendChild(input);
      control = input;
    } else if (feat.type === 'policy') {
      control = slot.appendChild(policySelect(CREDITS_POLICY_OPTIONS, features[feat.key], function (value) { saveChatGpt(feat.key, value); }));
    } else if (feat.type === 'summary') {
      control = slot.appendChild(policySelect(REASONING_SUMMARY_OPTIONS, features[feat.key], function (value) { saveChatGpt(feat.key, value); }));
    } else if (feat.type === 'freeseat') {
      control = slot.appendChild(policySelect(FREE_SEAT_ORDER_OPTIONS, features[feat.key], function (value) { saveChatGpt(feat.key, value); }));
    } else {
      const select = document.createElement('select');
      select.className = 'feature-select';
      [''].concat(chatgptState.models).forEach(function (model) {
        const option = document.createElement('option');
        option.value = model;
        option.textContent = model === '' ? '(None)' : model;
        option.selected = features[feat.key] === model;
        select.appendChild(option);
      });
      select.addEventListener('change', function () { saveChatGpt(feat.key, select.value); });
      control = slot.appendChild(select);
    }
    control.id = id;
    grid.appendChild(row);
  }
  // Auto-reload is a property of each account, so each seat may differ from
  // the instance's policy - stricter for one that reloads, looser for one
  // whose credits are meant to be spent.
  var seats = chatgptState.seats || [];
  for (const seat of seats) {
    const options = [{ value: 'inherit', label: 'Same as above (' + features.creditsPolicy + ')' }].concat(CREDITS_POLICY_OPTIONS);
    const select = policySelect(options, seat.creditsPolicy || 'inherit', function (value) {
      const patch = {};
      patch[seat.id] = value;
      saveChatGpt('seatCreditsPolicy', patch);
    });
    select.id = 'chatgpt-seat-' + seat.id;
    grid.appendChild(settingRowEl({
      label: 'Credits: ' + seat.id,
      desc: seat.label + ' \u2014 overrides the Codex Credits policy for this seat only',
      forId: select.id,
    }, select));
  }
}

function policySelect(options, current, onChange) {
  const select = document.createElement('select');
  select.className = 'feature-select';
  options.forEach(function (choice) {
    const option = document.createElement('option');
    option.value = choice.value;
    option.textContent = choice.label;
    option.selected = current === choice.value;
    select.appendChild(option);
  });
  select.addEventListener('change', function () { onChange(select.value); });
  return select;
}

async function saveChatGpt(key, value) {
  const patch = {};
  patch[key] = value;
  const res = await fetch('/settings/api/chatgpt', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) {
    const err = await res.json().catch(function () { return {}; });
    alert(err.error || 'Failed to save ChatGPT settings');
  } else {
    showSaved();
  }
  await loadChatGpt();
}

async function resetChatGpt() {
  await fetch('/settings/api/chatgpt', { method: 'DELETE' });
  await loadChatGpt();
  showSaved();
}

function showSaved() {
  const el = document.getElementById('saveIndicator');
  el.classList.add('visible');
  setTimeout(() => el.classList.remove('visible'), 1500);
}

function hasAnyEnabled(features) {
  return features.codeSystemPrompt || !features.clientSystemPrompt || features.claudeMd !== 'off' || features.memory || features.dreaming ||
         features.thinking !== 'disabled' || features.thinkingPassthrough || features.defaultEffort ||
         features.sharedMemory || features.webFetchPreflight === false ||
         features.claudeAiConnectors || features.maxBudgetUsd > 0 ||
         features.fallbackModel || features.sdkDebug ||
         features.additionalDirectories;
}

function selectAdapter(adapter) {
  selectedAdapter = adapter;
  render();
}

function renderTabs() {
  const tabs = document.getElementById('adapterTabs');
  tabs.innerHTML = '';

  for (const adapter of Object.keys(currentConfig)) {
    const tabLabel = ADAPTER_LABELS[adapter] || adapter;
    const tab = document.createElement('div');
    tab.className = 'tab' + (adapter === selectedAdapter ? ' active' : '');
    tab.dataset.adapter = adapter;
    tab.textContent = tabLabel;
    // Stacked cards showed every harness's state at once and one body at a
    // time cannot, so a harness that is off its defaults says so on its tab.
    if (hasAnyEnabled(currentConfig[adapter] || {})) {
      const dot = document.createElement('span');
      dot.className = 'tab-dot';
      dot.title = 'Customized — not on defaults';
      tab.appendChild(dot);
    }
    tab.addEventListener('click', function () { selectAdapter(adapter); });
    tabs.appendChild(tab);
  }
}

function adapterCard(adapter) {
  const label = ADAPTER_LABELS[adapter] || adapter;
  const features = currentConfig[adapter] || {};
  const active = hasAnyEnabled(features);

  const card = document.createElement('div');
  card.className = 'adapter-card';
  card.innerHTML = '<div class="adapter-header">' +
    '<span class="adapter-name">' + label + '</span>' +
    '<div style="display:flex;gap:8px;align-items:center">' +
      '<span class="adapter-badge ' + (active ? 'badge-active' : 'badge-inactive') + '">' +
        (active ? 'Active' : 'Default') +
      '</span>' +
      '<button class="reset-btn" onclick="resetAdapter(\\''+adapter+'\\')">Reset</button>' +
    '</div>' +
  '</div>';

  const grid = document.createElement('div');
  grid.className = 'setting-grid';

  for (const feat of FEATURES) {
    const id = 'feat-' + adapter + '-' + feat.key;
    let control = '';
    if (feat.type === 'toggle') {
      const checked = features[feat.key] ? 'checked' : '';
      control =
        '<label class="toggle"><input type="checkbox" id="' + id + '" ' + checked +
        ' onchange="saveFeature(\\''+adapter+'\\', \\''+feat.key+'\\', this.checked)">' +
        '<span class="toggle-track"></span></label>';
    } else if (feat.type === 'select') {
      const options = feat.options.map(o => {
        const label = o === '' ? '(None)' : o.charAt(0).toUpperCase()+o.slice(1);
        return '<option value="'+o+'"'+(features[feat.key]===o?' selected':'')+'>'+label+'</option>';
      }).join('');
      control =
        '<select class="feature-select" id="' + id + '" onchange="saveFeature(\\''+adapter+'\\', \\''+feat.key+'\\', this.value)">' +
        options + '</select>';
    } else if (feat.type === 'number') {
      const value = features[feat.key] ?? 0;
      control =
        '<input type="number" class="feature-select" id="' + id + '" style="width:80px;text-align:right" min="0" step="0.01" value="'+value+'"' +
        ' onchange="saveFeature(\\''+adapter+'\\', \\''+feat.key+'\\', parseFloat(this.value)||0)">';
    } else if (feat.type === 'text') {
      const value = (features[feat.key] ?? '').toString().replace(/"/g, '&quot;');
      control =
        '<input type="text" class="feature-select" id="' + id + '" style="width:220px" value="'+value+'"' +
        ' onchange="saveFeature(\\''+adapter+'\\', \\''+feat.key+'\\', this.value)">';
    }

    grid.insertAdjacentHTML('beforeend', settingRowHtml({ label: feat.label, desc: feat.desc, forId: id, controlHtml: control }));
  }

  card.appendChild(grid);
  return card;
}

function render() {
  const names = Object.keys(currentConfig);
  if (names.indexOf(selectedAdapter) === -1) selectedAdapter = names[0] || null;

  renderTabs();

  const container = document.getElementById('adapters');
  container.innerHTML = '';
  if (selectedAdapter) container.appendChild(adapterCard(selectedAdapter));
}

// ---- Model pricing (telemetry cost estimate) ----
let pricingData = { builtin: {}, overrides: {} };

function fmtRate(v) { return String(Math.round(v * 10000) / 10000); }

async function loadPricing() {
  const res = await fetch('/settings/api/pricing');
  pricingData = await res.json();
  renderPricing();
}

async function putPricing(model, rates) {
  const res = await fetch('/settings/api/pricing/' + encodeURIComponent(model), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(rates),
  });
  if (!res.ok) {
    const err = await res.json().catch(function () { return {}; });
    alert('Could not save pricing: ' + (err.error || ('HTTP ' + res.status)));
    return false;
  }
  showSaved();
  return true;
}

async function removePricing(model) {
  await fetch('/settings/api/pricing/' + encodeURIComponent(model), { method: 'DELETE' });
  showSaved();
  await loadPricing();
}

function rateCell(value, onCommit) {
  const td = document.createElement('td');
  const input = document.createElement('input');
  input.type = 'number';
  input.min = '0';
  input.step = '0.01';
  input.className = 'pricing-input';
  input.value = fmtRate(value);
  input.addEventListener('change', onCommit);
  td.appendChild(input);
  return { td: td, input: input };
}

function renderPricing() {
  const tbody = document.getElementById('pricingRows');
  tbody.innerHTML = '';
  const models = Array.from(new Set(
    Object.keys(pricingData.builtin).concat(Object.keys(pricingData.overrides))
  )).sort();

  for (const model of models) {
    const override = pricingData.overrides[model];
    const effective = override || pricingData.builtin[model];
    const tr = document.createElement('tr');

    const nameTd = document.createElement('td');
    nameTd.className = 'pricing-model';
    nameTd.textContent = model;
    tr.appendChild(nameTd);

    const cells = [];
    const commit = async function () {
      const rates = {
        inputPerMTok: parseFloat(cells[0].input.value),
        outputPerMTok: parseFloat(cells[1].input.value),
        cacheReadPerMTok: parseFloat(cells[2].input.value),
        cacheWritePerMTok: parseFloat(cells[3].input.value),
      };
      for (const k in rates) { if (!isFinite(rates[k]) || rates[k] < 0) return; }
      if (await putPricing(model, rates)) await loadPricing();
    };
    ['inputPerMTok', 'outputPerMTok', 'cacheReadPerMTok', 'cacheWritePerMTok'].forEach(function (key) {
      const cell = rateCell(effective[key], commit);
      cells.push(cell);
      tr.appendChild(cell.td);
    });

    const badgeTd = document.createElement('td');
    const badge = document.createElement('span');
    badge.className = 'pricing-badge ' + (override ? 'badge-override' : 'badge-builtin');
    badge.textContent = override ? 'Override' : 'Built-in';
    badgeTd.appendChild(badge);
    tr.appendChild(badgeTd);

    const actionTd = document.createElement('td');
    if (override) {
      const btn = document.createElement('button');
      btn.className = 'reset-btn';
      btn.textContent = pricingData.builtin[model] ? 'Reset' : 'Remove';
      btn.addEventListener('click', function () { removePricing(model); });
      actionTd.appendChild(btn);
    }
    tr.appendChild(actionTd);

    tbody.appendChild(tr);
  }
}

async function addPricingModel() {
  const name = document.getElementById('newModelName').value.trim();
  const inputRate = parseFloat(document.getElementById('newModelInput').value);
  const outputRate = parseFloat(document.getElementById('newModelOutput').value);
  if (!name) { alert('Enter a model id'); return; }
  if (!isFinite(inputRate) || !isFinite(outputRate)) { alert('Enter input and output rates (USD per million tokens)'); return; }
  const rates = { inputPerMTok: inputRate, outputPerMTok: outputRate };
  const cacheRead = parseFloat(document.getElementById('newModelCacheRead').value);
  const cacheWrite = parseFloat(document.getElementById('newModelCacheWrite').value);
  if (isFinite(cacheRead)) rates.cacheReadPerMTok = cacheRead;
  if (isFinite(cacheWrite)) rates.cacheWritePerMTok = cacheWrite;
  if (await putPricing(name, rates)) {
    ['newModelName', 'newModelInput', 'newModelOutput', 'newModelCacheRead', 'newModelCacheWrite'].forEach(function (id) {
      document.getElementById(id).value = '';
    });
    await loadPricing();
  }
}

async function loadRouting() {
  const res = await fetch('/settings/api/routing');
  const cfg = await res.json();
  const el = document.getElementById('routing-body');
  const sources = cfg.envSources || {};
  const saved = cfg.saved || {};
  const orderText = (order) => Array.isArray(order) && order.length ? order.join(', ') : null;
  const modeEnv = envOverrideText(sources.routing, cfg.routing, saved.routing || null);
  const orderEnv = envOverrideText(sources.profileOrder, orderText(cfg.profileOrder), orderText(saved.profileOrder));
  let h = settingRowHtml({
    label: 'Mode',
    forId: 'routing-mode',
    controlHtml: '<select id="routing-mode" class="feature-select">'
      + (cfg.modes || ['active','sticky','priority']).map(m => '<option value="'+m+'"'+(cfg.routing===m?' selected':'')+'>'+m+'</option>').join('')
      + '</select>',
    envText: modeEnv,
  });
  var usesPool = cfg.routing === 'priority' || cfg.routing === 'active+priority';
  h += '<div id="routing-order-wrap" style="margin-top:14px;'+(usesPool?'':'display:none')+'">'
    + '<div style="color:var(--muted);font-size:13px;margin-bottom:8px">'
    + (cfg.routing === 'active+priority'
        ? 'Fallback order - used when the active profile runs out. The active profile always goes first, wherever it sits in this list.'
        : 'Pool order — highest priority first. Drained top to bottom.')
    + '</div>'
    + (orderEnv ? '<div class="setting-env" style="margin-bottom:8px">' + telemetryEsc(orderEnv) + '</div>' : '')
    + '<ol id="routing-order" style="margin:0;padding-left:22px">'
    + cfg.profileOrder.map((id, i) =>
        '<li style="padding:4px 0;color:var(--text)">'
        + '<span style="font-family:var(--mono, monospace)">'+id+'</span>'
        + ' <button data-move="up" data-i="'+i+'" style="margin-left:10px;background:var(--surface);color:var(--muted);border:1px solid var(--border);border-radius:4px;padding:1px 8px;cursor:pointer"'+(i===0?' disabled':'')+'>&uarr;</button>'
        + ' <button data-move="down" data-i="'+i+'" style="background:var(--surface);color:var(--muted);border:1px solid var(--border);border-radius:4px;padding:1px 8px;cursor:pointer"'+(i===cfg.profileOrder.length-1?' disabled':'')+'>&darr;</button>'
        + '</li>').join('')
    + '</ol></div>';
  el.innerHTML = h;
  document.getElementById('routing-mode').addEventListener('change', async (e) => {
    const updated = await fetch('/settings/api/routing', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ routing: e.target.value }) });
    if (updated.ok && window.meridianHeaderRefresh) window.meridianHeaderRefresh();
    await loadRouting();
  });
  el.querySelectorAll('button[data-move]').forEach(btn => btn.addEventListener('click', async () => {
    const i = Number(btn.dataset.i);
    const j = btn.dataset.move === 'up' ? i - 1 : i + 1;
    const order = cfg.profileOrder.slice();
    const tmp = order[i]; order[i] = order[j]; order[j] = tmp;
    await fetch('/settings/api/routing', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ profileOrder: order }) });
    await loadRouting();
  }));
}

function telemetryBytes(n) {
  if (n == null) return null;
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
  if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB';
  return (n / (1024 * 1024 * 1024)).toFixed(1) + ' GB';
}

function telemetryEsc(s) {
  return String(s).replace(/[&<>"']/g, function (ch) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
  });
}

// The saved value drives the form; the EFFECTIVE one is what the proxy is
// actually doing, shown as the row's "now:" line. Rendering only the former is
// the failure mode this whole card exists to avoid — a form that reads back
// what you typed and implies it landed.
function nowLine(effective) {
  return 'now: ' + effective;
}

async function loadTelemetry() {
  const res = await fetch('/settings/api/telemetry');
  const cfg = await res.json();
  const el = document.getElementById('telemetry-body');
  const live = cfg.effective || {};
  const lim = cfg.limits || {};
  const sources = cfg.envSources || {};
  const wanted = cfg.wanted || {};
  const saved = cfg.saved || {};
  const persisting = live.kind === 'sqlite';
  const backend = (persist) => persist == null ? null : (persist ? 'SQLite' : 'memory');
  const amount = (n, unit) => n == null ? null : n.toLocaleString() + ' ' + unit;

  const num = (key, value, suffix) => {
    const l = lim[key] || { min: 1, max: 1000000 };
    return '<input type="number" class="setting-input" id="tel-' + key + '" value="' + (value == null ? '' : value) + '"'
      + ' min="' + l.min + '" max="' + l.max + '" step="1" placeholder="default" style="width:110px">'
      + (suffix ? '<span class="setting-unit">' + suffix + '</span>' : '');
  };

  let h = '<div class="setting-stack">' + settingRowHtml({
    label: 'Persist to SQLite',
    forId: 'tel-persist',
    controlHtml: '<input type="checkbox" id="tel-persist"' + (wanted.persist ? ' checked' : '') + '>',
    statusHtml: [nowLine(persisting ? 'SQLite' : 'memory')],
    envText: envOverrideText(sources.telemetryPersist, backend(wanted.persist), backend(saved.telemetryPersist)),
  });

  h += settingRowHtml({
    label: 'Retention',
    forId: 'tel-telemetryRetentionDays',
    controlHtml: num('telemetryRetentionDays', saved.telemetryRetentionDays, 'days'),
    statusHtml: [nowLine(persisting ? (live.retentionDays + 'd') : 'n/a while in memory')],
    envText: envOverrideText(sources.telemetryRetentionDays, amount(wanted.retentionDays, 'days'), amount(saved.telemetryRetentionDays, 'days')),
  });

  h += settingRowHtml({
    label: 'Request ring size',
    forId: 'tel-telemetrySize',
    controlHtml: num('telemetrySize', saved.telemetrySize, 'rows'),
    statusHtml: [nowLine(persisting ? 'n/a while persisting' : (live.capacity == null ? '—' : live.capacity.toLocaleString()))],
    envText: envOverrideText(sources.telemetrySize, amount(wanted.telemetrySize, 'rows'), amount(saved.telemetrySize, 'rows')),
  });

  h += settingRowHtml({
    label: 'Diagnostic log size',
    forId: 'tel-diagnosticLogSize',
    controlHtml: num('diagnosticLogSize', saved.diagnosticLogSize, 'entries'),
    statusHtml: [nowLine(persisting ? 'n/a while persisting' : (live.diagnosticLogCapacity == null ? '—' : live.diagnosticLogCapacity.toLocaleString()))],
    envText: envOverrideText(sources.diagnosticLogSize, amount(wanted.diagnosticLogSize, 'entries'), amount(saved.diagnosticLogSize, 'entries')),
  }) + '</div>';

  const held = (live.held == null ? 0 : live.held).toLocaleString();
  let state = 'Holding ' + held + ' request' + (live.held === 1 ? '' : 's');
  if (persisting) {
    state += ' in ' + telemetryEsc(live.dbPath || 'SQLite');
    const size = telemetryBytes(live.dbBytes);
    if (size) state += ' (' + size + ')';
  } else {
    state += ' in memory — lost on restart';
  }
  h += '<div class="pricing-note" style="margin-top:4px">' + state + '</div>';

  // The only honest thing a page can offer for a restart-scoped setting: name
  // the exact command for how THIS proxy was started. Guessing systemctl at a
  // process started by hand sends someone chasing a unit that does not exist.
  if (cfg.pendingRestart && cfg.pendingRestart.length > 0) {
    const sup = cfg.supervision || {};
    h += '<div class="pricing-note" style="margin-top:10px;color:var(--yellow)">'
      + 'Saved, but not in effect: <strong>' + cfg.pendingRestart.map(telemetryEsc).join('</strong>, <strong>') + '</strong>. '
      + (sup.restartCommand
          ? 'Restart to apply: <code style="color:var(--text)">' + telemetryEsc(sup.restartCommand) + '</code>'
          : 'Restart Meridian to apply.')
      + '</div>';
  }

  h += '<div class="pricing-note" style="margin-top:10px">'
    + 'Leave a number blank to use the default. The database path is set with '
    + '<code>MERIDIAN_TELEMETRY_DB</code> and is deliberately not editable here.'
    + '</div>';

  el.innerHTML = h;

  document.getElementById('tel-persist').addEventListener('change', async (e) => {
    await putTelemetry({ telemetryPersist: e.target.checked });
  });
  ['telemetryRetentionDays', 'telemetrySize', 'diagnosticLogSize'].forEach((key) => {
    const input = document.getElementById('tel-' + key);
    if (!input) return;
    input.addEventListener('change', async () => {
      const raw = input.value.trim();
      const body = {};
      body[key] = raw === '' ? null : Number(raw);
      await putTelemetry(body);
    });
  });
}

async function putTelemetry(body) {
  const res = await fetch('/settings/api/telemetry', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    alert(err.error || 'Failed to save telemetry settings');
  } else {
    showSaved();
  }
  await loadTelemetry();
}

async function loadTranscripts() {
  const cfg = await (await fetch('/settings/api/transcripts')).json();
  const lim = cfg.limits || { min: 1, max: 3650 };
  const eff = cfg.effective || {};
  const days = (n) => n == null || n === 0 ? null : n.toLocaleString() + ' days';
  const now = eff.days > 0 ? 'Claude Code deletes its files older than ' + days(eff.days) : 'off, nothing is deleted';

  document.getElementById('transcripts-body').innerHTML = settingRowHtml({
    label: 'Delete after',
    forId: 'tr-days',
    controlHtml: '<input type="number" class="setting-input" id="tr-days" value="' + (cfg.saved == null ? '' : cfg.saved) + '"'
      + ' min="' + lim.min + '" max="' + lim.max + '" step="1" placeholder="off" style="width:110px">'
      + '<span class="setting-unit">days</span>',
    desc: 'Leave blank or 0 for off. ' + lim.min + ' to ' + lim.max + ' days turns the cleanup on.',
    statusHtml: [nowLine(telemetryEsc(now))],
    envText: envOverrideText((cfg.envSources || {}).transcriptRetentionDays, eff.days > 0 ? days(eff.days) : 'off', days(cfg.saved)),
  });

  document.getElementById('tr-days').addEventListener('change', async (e) => {
    const raw = e.target.value.trim();
    await putTranscripts({ transcriptRetentionDays: raw === '' ? null : Number(raw) });
  });
}

async function putTranscripts(body) {
  const res = await fetch('/settings/api/transcripts', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    alert(err.error || 'Failed to save transcript retention');
  } else {
    showSaved();
  }
  await loadTranscripts();
}

async function loadUpdates() {
  const cfg = await (await fetch('/settings/api/updates')).json();
  const build = cfg.build || {};

  let state;
  if (cfg.envOptOut) state = 'forced off';
  else if (!cfg.checkForUpdates) state = 'not checking';
  else if (!build.latest) state = 'checking…';
  else state = build.updateAvailable ? telemetryEsc(build.latest) + ' available' : 'up to date';

  document.getElementById('updates-body').innerHTML = settingRowHtml({
    label: 'Check for updates',
    forId: 'upd-enabled',
    controlHtml: '<input type="checkbox" id="upd-enabled"' + (cfg.checkForUpdates ? ' checked' : '') + (cfg.envOptOut ? ' disabled' : '') + '>',
    statusHtml: [
      nowLine(state),
      'Running ' + telemetryEsc(build.version || 'unknown')
        + (build.source && build.source !== 'npm' ? ' from a ' + telemetryEsc(build.source) + ' build; the header shows its separate release and runtime provenance' : '')
        + '.',
    ],
    envText: !cfg.envOptOut ? null
      : cfg.checkForUpdates
        ? envOverrideText({ name: 'MERIDIAN_NO_UPDATE_CHECK', value: null }, 'off, no update checks', 'on')
        : 'In use: off, no update checks, from MERIDIAN_NO_UPDATE_CHECK (env); this setting is off as well',
  }) + pluginUpdatesHtml(cfg);

  const box = document.getElementById('upd-enabled');
  if (box && !cfg.envOptOut) box.addEventListener('change', (e) => putUpdates(e.target.checked));
}

function pluginUpdateState(p, enabled) {
  if (!p.checkable) return 'not checkable: ' + telemetryEsc(p.reason || 'no npm package');
  const installed = telemetryEsc(p.installed);
  const failed = p.error ? ' <span style="color:var(--red)">(last check failed: ' + telemetryEsc(p.error) + ')</span>' : '';
  if (!enabled) return installed;
  if (p.updateAvailable) return installed + ' → <span style="color:var(--yellow)">' + telemetryEsc(p.latest) + ' available</span>' + failed;
  if (p.latest) return installed + ', <span style="color:var(--green)">up to date</span>' + failed;
  return installed + (p.error ? failed : ', checking…');
}

function pluginUpdatesHtml(cfg) {
  const plugins = cfg.plugins || [];
  if (plugins.length === 0) return '<div class="pricing-note">No plugins loaded.</div>';
  return '<div class="pricing-note" style="margin-bottom:6px">Plugins</div>' + plugins.map(function (p) {
    return '<div style="display:flex;align-items:baseline;gap:12px;margin-bottom:8px;flex-wrap:wrap;font-size:13px">'
      + '<span style="color:var(--muted);width:150px;overflow-wrap:anywhere">' + telemetryEsc(p.name) + '</span>'
      + (p.package ? '<code>' + telemetryEsc(p.package) + '</code>' : '')
      + '<span style="color:var(--muted);font-size:12px">' + pluginUpdateState(p, cfg.enabled) + '</span>'
      + '</div>';
  }).join('');
}

async function putUpdates(checkForUpdates) {
  const res = await fetch('/settings/api/updates', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ checkForUpdates }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    alert(err.error || 'Failed to save update settings');
  } else {
    showSaved();
    if (window.meridianHeaderRefresh) window.meridianHeaderRefresh();
  }
  await loadUpdates();
}

function claudeExeCandidate(c) {
  if (!c || !c.path) return '<span style="color:var(--muted)">' + telemetryEsc((c && c.detail) || 'not available') + '</span>';
  return '<code>' + telemetryEsc(c.path) + '</code> '
    + (c.version ? telemetryEsc(c.version) : '<span style="color:var(--yellow)">' + telemetryEsc(c.detail || 'version unknown') + '</span>');
}

async function loadClaudeExecutable() {
  let cfg;
  try {
    const response = await fetch('/settings/api/claude-executable');
    cfg = await response.json();
    if (!response.ok) throw new Error(cfg.error || 'Failed to load the Claude Code executable');
  } catch (error) {
    document.getElementById('claude-exe-body').innerHTML = '<div role="alert" style="color:var(--red)">'
      + telemetryEsc(error.message || 'Failed to load the Claude Code executable')
      + '</div><button class="add-btn" id="claude-exe-retry" style="margin-top:12px">Retry</button>';
    document.getElementById('claude-exe-retry').addEventListener('click', loadClaudeExecutable);
    return;
  }
  const cands = cfg.candidates || {};
  const modes = cfg.modes || ['system', 'bundled', 'custom'];
  const select = '<select id="claude-exe-mode" class="feature-select">'
    + modes.map(m => '<option value="' + m + '"' + (cfg.mode === m ? ' selected' : '') + '>' + m + '</option>').join('')
    + '</select>';
  const active = cfg.active
    ? claudeExeCandidate(cfg.active) + ' <span style="color:var(--muted)">(' + telemetryEsc(cfg.active.source) + ')</span>'
    : '<span style="color:var(--red)">' + telemetryEsc(cfg.activeError || 'none resolved') + '</span>';
  let envText = null;
  if (cfg.envOverride && cfg.active && cfg.active.source === 'env') {
    envText = envOverrideText({ name: 'MERIDIAN_CLAUDE_PATH', value: null },
      cfg.active.path + (cfg.active.version ? ' ' + cfg.active.version : ''),
      cfg.mode === 'custom' && cfg.customPath ? 'custom ' + cfg.customPath : cfg.mode);
  } else if (cfg.envOverride) {
    envText = 'MERIDIAN_CLAUDE_PATH is set but not used: ' + (cfg.envOverride.detail || 'it cannot run');
  }
  let h = '<div class="setting-stack">' + settingRowHtml({
    label: 'Executable',
    forId: 'claude-exe-mode',
    controlHtml: select,
    statusHtml: [
      nowLine(active),
      'System: ' + claudeExeCandidate(cands.system),
      'Bundled: ' + claudeExeCandidate(cands.bundled),
    ],
    envText: envText,
  });
  h += settingRowHtml({
    label: 'Custom path',
    forId: 'claude-exe-path',
    controlHtml: '<input type="text" class="setting-input" id="claude-exe-path" style="width:320px"'
      + ' placeholder="/absolute/path/to/claude" value="' + telemetryEsc(cfg.customPath || '') + '">'
      + '<button class="add-btn" id="claude-exe-use">Use this path</button>',
    statusHtml: cfg.customPath ? ['Custom: ' + claudeExeCandidate(cands.custom)] : [],
  }) + '</div>';
  document.getElementById('claude-exe-body').innerHTML = h;

  const pathInput = document.getElementById('claude-exe-path');
  const chosenPath = () => pathInput.value.trim() || undefined;
  document.getElementById('claude-exe-mode').addEventListener('change', (e) => {
    putClaudeExecutable(e.target.value === 'custom' ? { mode: 'custom', path: chosenPath() } : { mode: e.target.value });
  });
  document.getElementById('claude-exe-use').addEventListener('click', () => putClaudeExecutable({ mode: 'custom', path: chosenPath() }));
}

// Saving runs the chosen executable's --version first, which a cold binary can
// take a while to answer, so the controls stay disabled until the reply.
async function putClaudeExecutable(body) {
  document.querySelectorAll('#claude-exe-body select, #claude-exe-body input, #claude-exe-body button')
    .forEach(control => { control.disabled = true; });
  try {
    const res = await fetch('/settings/api/claude-executable', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      alert(err.error || 'Failed to save the Claude Code executable');
    } else {
      showSaved();
    }
  } catch {
    alert('Failed to save the Claude Code executable');
  }
  await loadClaudeExecutable();
}

async function loadHeaderSettings() {
  const cfg = await (await fetch('/settings/api/header')).json();
  document.getElementById('header-body').innerHTML = settingRowHtml({
    label: 'Show hostname',
    forId: 'hdr-hostname',
    controlHtml: '<input type="checkbox" id="hdr-hostname"' + (cfg.showHostname ? ' checked' : '') + '>',
    statusHtml: [
      nowLine(cfg.showHostname ? 'shown' : 'hidden'),
      'This machine: <code>' + telemetryEsc(cfg.hostname || 'unknown') + '</code>',
    ],
  });
  document.getElementById('hdr-hostname').addEventListener('change', (e) => putHeaderSettings(e.target.checked));
}

async function putHeaderSettings(showHostname) {
  const checkbox = document.getElementById('hdr-hostname');
  checkbox.disabled = true;
  try {
    const res = await fetch('/settings/api/header', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ showHostname }),
    });
    if (!res.ok) {
      checkbox.checked = !showHostname;
      const err = await res.json().catch(() => ({}));
      alert(err.error || 'Failed to save header settings');
    } else {
      showSaved();
      if (window.meridianHeaderRefresh) window.meridianHeaderRefresh();
    }
  } catch {
    checkbox.checked = !showHostname;
    alert('Failed to save header settings');
  } finally {
    try { await loadHeaderSettings(); }
    catch { alert('Failed to reload header settings'); }
    checkbox.disabled = false;
  }
}

// Event hooks (/settings/api/hooks). Targets are edited in place and saved
// together; each keeps the events it was saved with.
let hooksState = null;

const hookInputStyle = 'flex:1;min-width:220px;background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:6px;padding:6px 10px;font-family:var(--mono, monospace);font-size:12px';

function hookEventsNote(events) {
  return '<span style="color:var(--muted);font-size:11px;white-space:nowrap">'
    + (events && events.length ? telemetryEsc(events.join(', ')) : 'all events') + '</span>';
}

function hookRows(kind, field, placeholder) {
  const list = hooksState.draft[kind];
  return list.map(function (entry, i) {
    return '<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap">'
      + '<input type="text" data-hook-kind="' + kind + '" data-hook-i="' + i + '" value="' + telemetryEsc(entry[field] || '') + '" placeholder="' + placeholder + '" style="' + hookInputStyle + '">'
      + hookEventsNote(entry.events)
      + '<button class="reset-btn" data-hook-remove="' + kind + '" data-hook-i="' + i + '">Remove</button>'
      + '</div>';
  }).join('');
}

function renderHooks() {
  const cfg = hooksState.cfg;
  const el = document.getElementById('hooks-body');
  const pub = cfg.publicUrl || {};
  const pubEnvName = (pub.envSource && pub.envSource.name) || 'MERIDIAN_PUBLIC_URL';
  let h = settingRowHtml({
    label: 'Public URL',
    forId: 'hooks-public-url',
    controlHtml: '<input type="text" class="setting-input" id="hooks-public-url" value="' + telemetryEsc(pub.saved || '') + '" placeholder="https://meridian.example" style="width:320px;font-family:var(--mono, monospace)">',
    statusHtml: [nowLine(pub.effective ? telemetryEsc(pub.effective) : 'the address each sign-in is started from')],
    envText: pub.env === '(invalid)'
      ? pubEnvName + ' is set but is not a valid public URL, so it is ignored' + (pub.saved ? '; saved setting ' + pub.saved + ' is in use' : '')
      : pub.env ? envOverrideText(pub.envSource, pub.effective, pub.saved || null) : null,
  });

  h += '<div style="color:var(--muted);font-size:13px;margin:6px 0 8px">Webhooks</div>'
    + hookRows('webhooks', 'url', 'https://hooks.example/meridian')
    + '<button class="reset-btn" id="hooks-add-webhook">Add webhook</button>';
  h += '<div style="color:var(--muted);font-size:13px;margin:16px 0 8px">Commands</div>'
    + hookRows('commands', 'command', '/path/to/program --flag')
    + '<button class="reset-btn" id="hooks-add-command">Add command</button>';

  const envTargets = [cfg.environment && cfg.environment.webhook, cfg.environment && cfg.environment.command].filter(Boolean);
  if (envTargets.length) {
    h += '<div class="pricing-note" style="margin-top:14px">From the environment (MERIDIAN_HOOK_URL / MERIDIAN_HOOK_COMMAND), all events: <strong style="color:var(--text)">'
      + envTargets.map(telemetryEsc).join('</strong>, <strong style="color:var(--text)">') + '</strong></div>';
  }

  h += '<div style="display:flex;gap:8px;margin-top:16px">'
    + '<button class="add-btn" id="hooks-save">Save</button>'
    + '<button class="reset-btn" id="hooks-test">Send test event</button>'
    + '</div><div id="hooks-msg" class="pricing-note"></div>';

  const recent = cfg.recent || [];
  h += '<div style="color:var(--muted);font-size:13px;margin:18px 0 6px">Recent deliveries</div>';
  if (!recent.length) {
    h += '<div class="pricing-note" style="margin-top:0">None since this proxy started.</div>';
  } else {
    h += '<div class="pricing-scroll"><table class="pricing-table"><thead><tr><th>When</th><th>Event</th><th>Target</th><th>Result</th></tr></thead><tbody>'
      + recent.map(function (d) {
        const color = d.ok === true ? 'var(--green)' : d.ok === false ? 'var(--red)' : 'var(--muted)';
        const verdict = d.ok === true ? 'ok' : d.ok === false ? 'failed' : 'running';
        return '<tr><td style="white-space:nowrap">' + new Date(d.at).toLocaleTimeString() + '</td>'
          + '<td class="pricing-model">' + telemetryEsc(d.event) + '</td>'
          + '<td>' + telemetryEsc(d.target) + (d.source === 'env' ? ' <span style="color:var(--muted)">(env)</span>' : '') + '</td>'
          + '<td><span style="color:' + color + '">' + verdict + '</span>' + (d.ms != null ? ' <span style="color:var(--muted)">' + d.ms + 'ms</span>' : '')
          + (d.detail ? '<div style="color:var(--muted);font-size:11px">' + telemetryEsc(d.detail) + '</div>' : '') + '</td></tr>';
      }).join('')
      + '</tbody></table></div>';
  }
  el.innerHTML = h;

  el.querySelectorAll('input[data-hook-kind]').forEach(function (input) {
    input.addEventListener('input', function () {
      const entry = hooksState.draft[input.dataset.hookKind][Number(input.dataset.hookI)];
      entry[input.dataset.hookKind === 'webhooks' ? 'url' : 'command'] = input.value;
    });
  });
  el.querySelectorAll('button[data-hook-remove]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      hooksState.draft[btn.dataset.hookRemove].splice(Number(btn.dataset.hookI), 1);
      renderHooks();
    });
  });
  document.getElementById('hooks-add-webhook').addEventListener('click', function () { hooksState.draft.webhooks.push({ url: '' }); renderHooks(); });
  document.getElementById('hooks-add-command').addEventListener('click', function () { hooksState.draft.commands.push({ command: '' }); renderHooks(); });
  document.getElementById('hooks-public-url').addEventListener('input', function (e) { hooksState.publicUrl = e.target.value; });
  document.getElementById('hooks-save').addEventListener('click', saveHooks);
  document.getElementById('hooks-test').addEventListener('click', testHooks);
}

function setHooksMsg(text, isError) {
  const msg = document.getElementById('hooks-msg');
  if (!msg) return;
  msg.textContent = text;
  msg.style.color = isError ? 'var(--red)' : 'var(--muted)';
}

async function loadHooks() {
  const res = await fetch('/settings/api/hooks');
  const cfg = await res.json();
  const saved = cfg.saved || {};
  hooksState = {
    cfg: cfg,
    publicUrl: (cfg.publicUrl && cfg.publicUrl.saved) || '',
    draft: {
      webhooks: (saved.webhooks || []).map(function (w) { return { url: w.url, events: w.events }; }),
      commands: (saved.commands || []).map(function (c) { return { command: c.command, events: c.events }; }),
    },
  };
  renderHooks();
}

async function saveHooks() {
  const keep = function (entry) { return entry.events && entry.events.length ? { events: entry.events } : {}; };
  const body = {
    publicUrl: hooksState.publicUrl.trim() || null,
    hooks: {
      webhooks: hooksState.draft.webhooks.filter(function (w) { return w.url.trim(); }).map(function (w) { return Object.assign({ url: w.url.trim() }, keep(w)); }),
      commands: hooksState.draft.commands.filter(function (c) { return c.command.trim(); }).map(function (c) { return Object.assign({ command: c.command.trim() }, keep(c)); }),
    },
  };
  const res = await fetch('/settings/api/hooks', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) {
    const err = await res.json().catch(function () { return {}; });
    setHooksMsg(err.error || 'Failed to save event hooks', true);
    return;
  }
  showSaved();
  await loadHooks();
}

async function testHooks() {
  setHooksMsg('Sending\\u2026', false);
  const res = await fetch('/settings/api/hooks/test', { method: 'POST' });
  const data = await res.json().catch(function () { return {}; });
  await loadHooks();
  const deliveries = data.deliveries || [];
  setHooksMsg(deliveries.length ? deliveries.length + ' target(s) tried; results below.' : 'No target takes hooks.test. Save a target first.', false);
}

async function loadLayout() {
  const cfg = await (await fetch('/settings/api/layout')).json();
  const el = document.getElementById('layout-body');
  el.innerHTML = settingRowHtml({
    label: 'Layout',
    forId: 'layout-mode',
    controlHtml: '<select id="layout-mode" class="feature-select">'
      + (cfg.layouts || ['contained', 'wide']).map(l => '<option value="'+l+'"'+(cfg.layout===l?' selected':'')+'>'+l+'</option>').join('')
      + '</select>',
  });
  document.getElementById('layout-mode').addEventListener('change', (e) => putLayout(e.target.value));
}

async function putLayout(layout) {
  const res = await fetch('/settings/api/layout', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ layout }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    alert(err.error || 'Failed to save the layout');
  } else {
    const saved = await res.json();
    if (saved.layout === 'contained') document.documentElement.removeAttribute('data-layout');
    else document.documentElement.setAttribute('data-layout', saved.layout);
    showSaved();
  }
  await loadLayout();
}

loadConfig();
loadChatGpt();
loadPricing();
loadRouting();
loadTelemetry();
loadTranscripts();
loadUpdates();
loadClaudeExecutable();
loadHeaderSettings();
loadHooks();
loadLayout();
${profileBarJs}
</script>
</body>
</html>`
