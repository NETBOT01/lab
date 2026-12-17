#!/usr/bin/env node
// Lab bridge: every Lab page chat is a Claude Code CLI running in its own tmux session.
//
//   node lab/server.mjs            then open http://127.0.0.1:4777
//
//   LAB_REPO         folder the sessions work in (default: where you start the server)
//   LAB_PORT         default 4777
//   LAB_HOST         default 127.0.0.1
//
// Private: nothing is served until the entry code in lab/data/code has been typed on the lock screen.
//   LAB_CLAUDE_ARGS  extra flags for the claude CLI, e.g. "--permission-mode acceptEdits"
//
// Page "arch" -> tmux session lab-arch, "details" -> lab-details, new pages -> lab-p1, lab-p2 ...
// Watch any of them live with:  tmux attach -t lab-p1
// Messages go in with `tmux send-keys`; replies are read from Claude's own transcript file.

import http from 'node:http';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HERE, 'public');
const DATA = path.join(HERE, 'data');
const STATE_FILE = path.join(DATA, 'state.json');
const PORT = Number(process.env.LAB_PORT || 4777);
const HOST = process.env.LAB_HOST || '127.0.0.1';
// Entry code (8 digits) lives in lab/data/code; delete that file to get a new one on restart.
fs.mkdirSync(DATA, { recursive: true });
const CODE_FILE = path.join(DATA, 'code');
const SESS_FILE = path.join(DATA, 'sessions.json');
let CODE = '';
try { CODE = fs.readFileSync(CODE_FILE, 'utf8').replace(/\D/g, ''); } catch {}
if (CODE.length < 8) {
  CODE = String(randomInt(0, 1e8)).padStart(8, '0');
  fs.writeFileSync(CODE_FILE, CODE + '\n', { mode: 0o600 });
}
let logins = {}; // cookie value -> expiry (ms)
try { logins = JSON.parse(fs.readFileSync(SESS_FILE, 'utf8')); } catch {}
const saveLogins = () => fs.writeFileSync(SESS_FILE, JSON.stringify(logins), { mode: 0o600 });
const guard = { fails: 0, lockedUntil: 0 }; // wrong codes lock the door for everyone for a while
const REPO = path.resolve(process.env.LAB_REPO || process.cwd());
const EXTRA_ARGS = (process.env.LAB_CLAUDE_ARGS || '').split(/\s+/).filter(Boolean);
// Page sessions only write short pages, so they run at low effort by default (LAB_EFFORT, LAB_MODEL to change).
const EFFORT = process.env.LAB_EFFORT || 'low';
const MODEL = process.env.LAB_MODEL || '';
const PREFIX = 'lab-';
const MIME = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'assets', 'mime.json'), 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function which(bin) {
  try { return execFileSync('/usr/bin/which', [bin], { encoding: 'utf8' }).trim(); } catch { return ''; }
}
const TMUX = which('tmux');
const CLAUDE = which('claude');
if (!TMUX || !CLAUDE) {
  console.error(`Lab bridge needs tmux and claude on PATH (tmux: ${TMUX || 'missing'}, claude: ${CLAUDE || 'missing'})`);
  process.exit(1);
}
if (!fs.existsSync(REPO)) { console.error('LAB_REPO does not exist: ' + REPO); process.exit(1); }

// ---------- state (pages and the Claude session each one owns) ----------
let state = { next: 1, pages: {} };
try { state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch {}
if (state.repo && state.repo !== REPO) {
  // different repo: park this repo's pages in state.<folder>.json and pick up the new repo's, never delete them
  fs.writeFileSync(path.join(DATA, 'state.' + path.basename(state.repo) + '.json'), JSON.stringify(state, null, 1));
  try { state = JSON.parse(fs.readFileSync(path.join(DATA, 'state.' + path.basename(REPO) + '.json'), 'utf8')); } catch { state = { next: 1, pages: {} }; }
}
state.repo = REPO;
for (const [key, title] of [['arch', 'Architecture'], ['details', 'Details']]) {
  if (!state.pages[key]) state.pages[key] = { key, title, kind: key, sid: randomUUID() };
}
function saveState() {
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 1));
}
saveState();

// ---------- tmux ----------
const tname = (key) => PREFIX + key;
async function tmux(...args) { return (await run(TMUX, args, { maxBuffer: 4 << 20 })).stdout; }
async function alive(key) {
  try { await tmux('has-session', '-t', '=' + tname(key)); return true; } catch { return false; }
}
async function pane(key) {
  try { return await tmux('capture-pane', '-p', '-t', '=' + tname(key) + ':'); } catch { return ''; }
}
function transcriptPath(sid) {
  const root = path.join(os.homedir(), '.claude', 'projects');
  let dirs = [];
  try { dirs = fs.readdirSync(root); } catch {}
  for (const d of dirs) {
    const f = path.join(root, d, sid + '.jsonl');
    if (fs.existsSync(f)) return f;
  }
  return null;
}
const PAGES_DIR = path.join(DATA, 'pages');
const FORMAT_FILE = path.join(DATA, 'PAGE_FORMAT.md');
const mdFile = (key) => path.join(PAGES_DIR, key + '.md');
const verFile = (key) => path.join(PAGES_DIR, key + '.versions.json');
const excerptFile = (key) => path.join(PAGES_DIR, key + '.edit.md');
const commentsFile = (key) => path.join(PAGES_DIR, key + '.comments.json');
function loadComments(key) { try { return JSON.parse(fs.readFileSync(commentsFile(key), 'utf8')); } catch { return []; } }
function saveComments(key, list) { fs.mkdirSync(PAGES_DIR, { recursive: true }); fs.writeFileSync(commentsFile(key), JSON.stringify(list.slice(-200), null, 1)); }
const PAGE_FORMAT = [
  'Every page is one Markdown file. The app renders it as a polished page on phone and desktop, and the user can select any part of it and edit that part in place, so keep it well structured.',
  '',
  '## Changing the page',
  'The page is the Markdown file named in each message. Change it directly with your Edit and Write tools: create it with Write if it does not exist, and otherwise make the smallest edit that does the job (Edit only the lines that change; use Write only for a near-total rewrite).',
  'Never print the page in the chat. The app notices the file changed and shows it at once. After editing, reply with one or two plain sentences saying what changed; that is all the chat bubble shows.',
  'A quick question that should not change the page gets a plain-text answer and no edit.',
  '',
  '## Markdown to use',
  '- First line "# Title", then a one-sentence summary paragraph.',
  '- "## Section" headings with short paragraphs, so each part can be selected and edited on its own.',
  '- Bullet and numbered lists (nest with two spaces), **bold**, *italic*, `code`, [links](https://example.com).',
  '- Tables for inventories such as endpoints, settings or files: a header row, then a |---|---| line.',
  '- Callouts: a blockquote whose first line is [!NOTE], [!TIP] or [!WARNING].',
  '- Code blocks with a language tag.',
  '- Columns to show things side by side on wide screens (they stack on phones), for example a flow next to its timeline: a line ":::columns", then for each column a line "=== Column title" followed by its Markdown, then a closing ":::" line. Use 2 columns, at most 3. Use them whenever the user asks for side by side, or two parts belong together and are each fairly narrow.',
  '- A dropdown to switch between alternatives (for example Resume tailor / Cover letter): a line ":::dropdown", then for each option a line "=== Option name" followed by its Markdown (headings, lists, quotes all work inside), then a closing ":::" line. Only the chosen option is shown.',
  '- Diagrams: a code block tagged diagram. One connection per line as "Part A -> Part B : label" (label optional); describe a part with "Part A = what it does". The app draws it as a tappable map.',
  'Use real names, paths and numbers from the code. No HTML.',
  '',
  '## Changing one selected part',
  'A message tagged "[Lab edit eN ...]" asks you to change one selected part of the page; the tag gives the line numbers and a file holding that part alone.',
  'Reply with one short sentence, then ONLY the replacement Markdown for that part, keeping its list markers and indentation, between',
  '',
  '<<<LAB-EDIT eN',
  '...',
  'LAB-EDIT>>>',
  '',
  'Do not resend the whole page and do not change anything outside that part. An empty block deletes the part.',
].join('\n');
function systemPrompt(page) {
  const base = 'You are Lab, an assistant for understanding and changing the codebase in the current folder. ' +
    'Your chat text is shown in a small chat bubble: keep it short and plain. ';
  if (page.key === 'details') return base + 'This conversation belongs to the Details page: repo facts such as file and line counts, languages, dependencies and recent commits.';
  const fmt = `\nThe page format is in ${FORMAT_FILE}; read it before your first page.\n` + PAGE_FORMAT;
  if (page.key === 'arch') return base + 'This conversation belongs to the Architecture page: how the code fits together (apps, services, data stores, workers) and changes to that design. ' +
    'Always include a diagram of the main parts and their connections.' + fmt;
  return base + 'This conversation belongs to one page of the app. The user says what the page should show; work it out from the code.' + fmt;
}

// ---------- the page's Markdown: <key>.md is the current text, <key>.versions.json keeps the last 30 ----------
function loadStore(key) {
  try {
    const s = JSON.parse(fs.readFileSync(verFile(key), 'utf8'));
    return { versions: s.versions || [], seen: s.seen || [], asks: s.asks || {}, failed: s.failed || [] };
  } catch { return { versions: [], seen: [], asks: {}, failed: [] }; }
}
function saveStore(key, s) {
  fs.mkdirSync(PAGES_DIR, { recursive: true });
  s.versions = s.versions.slice(-30); s.seen = s.seen.slice(-1000);
  fs.writeFileSync(verFile(key), JSON.stringify(s, null, 1));
  const last = s.versions[s.versions.length - 1];
  if (last) { // only touch the file when its text really differs, so the session never sees a spurious "changed on disk"
    let disk = null;
    try { disk = fs.readFileSync(mdFile(key), 'utf8'); } catch {}
    if (disk == null || disk.replace(/\r\n?/g, '\n').replace(/\s+$/, '') !== last.md) fs.writeFileSync(mdFile(key), last.md + '\n');
  }
}
function addVersion(page, s, md, source, note) {
  md = String(md).replace(/\r\n?/g, '\n').replace(/\s+$/, '');
  s.versions.push({ at: new Date().toISOString(), source, note: note || '', md });
  const t = /^#\s+(.+?)\s*#*\s*$/m.exec(md);
  if (t && !page.named && !['arch', 'details'].includes(page.key) && page.title !== t[1].slice(0, 40)) { // a name the user typed always wins
    page.title = t[1].replace(/[*_`]/g, '').trim().slice(0, 40); page.kind = 'live'; saveState();
  }
}
// Put new text in place of lines [start, end) of the latest version; returns the new Markdown or null.
function splice(s, ask, text) {
  const last = s.versions[s.versions.length - 1];
  if (!last) return null;
  const lines = last.md.split('\n');
  const repl = String(text).replace(/\r\n?/g, '\n').replace(/^\n+|\s+$/g, '');
  const parts = repl ? repl.split('\n') : [];
  if (Number.isInteger(ask.start) && Number.isInteger(ask.end) && ask.start >= 0 && ask.end > ask.start && ask.end <= lines.length &&
      lines.slice(ask.start, ask.end).join('\n') === ask.original) {
    return [...lines.slice(0, ask.start), ...parts, ...lines.slice(ask.end)].join('\n');
  }
  // the lines moved (e.g. an edit above them): fall back to the unique original text
  const at = ask.original ? last.md.indexOf(ask.original) : -1;
  if (at < 0 || last.md.indexOf(ask.original, at + 1) >= 0) return null;
  return last.md.slice(0, at) + repl + last.md.slice(at + ask.original.length);
}
const PAGE_RE = /<<<LAB-PAGE[^\n]*\n([\s\S]*?)\n?[ \t]*LAB-PAGE>>>/;
const EDIT_RE = /<<<LAB-EDIT[ \t]+(e\d+)[^\n]*\n?([\s\S]*?)\n?[ \t]*LAB-EDIT>>>/;
function splitReply(text) {
  let page = null, edit = null, rest = text;
  let m = PAGE_RE.exec(rest);
  if (m) { page = m[1]; rest = rest.replace(PAGE_RE, ''); }
  m = EDIT_RE.exec(rest);
  if (m) { edit = { id: m[1], md: m[2] }; rest = rest.replace(EDIT_RE, ''); }
  rest = rest.replace(/```lab-page[^\n]*\n[\s\S]*?```/g, ''); // pages saved in the older JSON format
  if (!page && /<<<LAB-PAGE/.test(rest)) rest = rest.slice(0, rest.indexOf('<<<LAB-PAGE')) + '\n(The page came out cut off. Ask me to try again.)';
  rest = rest.replace(/^[ \t]*(```|~~~)[\w-]*[ \t]*\n[ \t]*(```|~~~)[ \t]*$/gm, '').trim();
  return { text: rest || (page ? 'Updated the page.' : edit ? 'Edited that part.' : ''), page, edit };
}
// The session edits <key>.md directly; once its turn is over, a changed file becomes a new version.
function fileSync(page, s) {
  let text;
  try { text = fs.readFileSync(mdFile(page.key), 'utf8'); } catch { return; }
  text = text.replace(/\r\n?/g, '\n').replace(/\s+$/, '');
  const last = s.versions[s.versions.length - 1];
  if (!text || (last && last.md === text)) return;
  addVersion(page, s, text, 'lab', 'Edited by Lab');
  saveStore(page.key, s);
}
function syncPage(page, replies) {
  const s = loadStore(page.key);
  const seen = new Set(s.seen);
  let changed = false;
  for (const r of replies) {
    if (seen.has(r.id)) continue;
    s.seen.push(r.id); seen.add(r.id); changed = true;
    if (r.page != null) addVersion(page, s, r.page, 'lab', 'Written by Lab');
    if (r.edit) {
      const ask = s.asks[r.edit.id];
      const md = ask ? splice(s, ask, r.edit.md) : null;
      if (md != null) addVersion(page, s, md, 'ask', 'Lab edited: ' + ask.instruction.slice(0, 80));
      else s.failed = [...(s.failed || []), r.id].slice(-50);
      delete s.asks[r.edit.id];
    }
  }
  if (changed) saveStore(page.key, s);
  const failed = new Set(s.failed || []);
  for (const r of replies) r.failed = failed.has(r.id);
  return s;
}

// One-time move of pages saved in the older JSON dashboard format to Markdown.
function jsonToMd(doc) {
  const s = (v) => (v == null ? '' : String(v)).replace(/\s*\n\s*/g, ' ').trim();
  const cell = (v) => s(v).replace(/\|/g, '\\|');
  const arr = (v) => (Array.isArray(v) ? v : []);
  const out = ['# ' + (s(doc.title) || 'Page')];
  if (doc.summary) out.push('', s(doc.summary));
  for (const b of arr(doc.blocks)) {
    if (!b || typeof b !== 'object') continue;
    const items = arr(b.items);
    out.push('');
    if (b.type === 'stats') {
      out.push('## ' + (s(b.title) || 'At a glance'), '', '| Measure | Value | Note |', '|---|---|---|');
      items.forEach((i) => out.push(`| ${cell(i.label)} | **${cell(i.value)}** | ${cell(i.note)} |`));
    } else if (b.type === 'flow') {
      out.push('## ' + (s(b.title) || 'How it works'), '');
      arr(b.steps).forEach((st, n) => {
        out.push(`${n + 1}. **${s(st.title)}**${st.detail ? ' — ' + s(st.detail) : ''}`);
        if (arr(st.tags).length) out.push('   ' + arr(st.tags).map((t) => '`' + s(t) + '`').join(' '));
      });
    } else if (b.type === 'diagram') {
      const nodes = arr(b.nodes), label = {};
      nodes.forEach((n) => { label[n.id] = s(n.label || n.id).replace(/->|[:=]/g, ' '); });
      out.push('## ' + (s(b.title) || 'How the parts connect'), '', '```diagram');
      arr(b.edges).forEach((e) => out.push(`${label[e.from] || s(e.from)} -> ${label[e.to] || s(e.to)}${e.label ? ' : ' + s(e.label) : ''}`));
      nodes.forEach((n) => { if (n.note) out.push(`${label[n.id]} = ${s(n.note)}`); });
      out.push('```');
    } else if (b.type === 'table') {
      const cols = arr(b.columns);
      if (b.title) out.push('## ' + s(b.title), '');
      out.push('| ' + cols.map(cell).join(' | ') + ' |', '|' + cols.map(() => '---').join('|') + '|');
      arr(b.rows).forEach((r) => out.push('| ' + arr(r).map(cell).join(' | ') + ' |'));
    } else if (b.type === 'bars') {
      if (b.title) out.push('## ' + s(b.title), '');
      out.push('| Item | Value |', '|---|---|');
      items.forEach((i) => out.push(`| ${cell(i.label)} | ${cell(i.value)}${cell(i.unit)} |`));
    } else if (b.type === 'cards') {
      if (b.title) out.push('## ' + s(b.title));
      items.forEach((i) => {
        out.push('', '### ' + s(i.title));
        if (i.text) out.push('', s(i.text));
        if (arr(i.tags).length) out.push('', arr(i.tags).map((t) => '`' + s(t) + '`').join(' '));
      });
    } else if (b.type === 'files') {
      out.push('## ' + (s(b.title) || 'Where the code lives'), '');
      items.forEach((i) => out.push(`- \`${s(i.path)}\`${i.note ? ' — ' + s(i.note) : ''}`));
    } else if (b.type === 'kv') {
      if (b.title) out.push('## ' + s(b.title), '');
      out.push('| Setting | Value |', '|---|---|');
      items.forEach((i) => out.push(`| ${cell(i.k)} | ${cell(i.v)} |`));
    } else if (b.type === 'note') {
      out.push('> [!' + ({ warn: 'WARNING', good: 'TIP' }[b.tone] || 'NOTE') + ']', '> ' + s(b.text));
    } else {
      if (b.title) out.push('## ' + s(b.title), '');
      items.forEach((i) => out.push('- ' + s(typeof i === 'string' ? i : i.text || i.title || JSON.stringify(i))));
    }
  }
  return out.join('\n');
}
function migrate() {
  for (const page of Object.values(state.pages)) {
    const old = path.join(PAGES_DIR, page.key + '.json');
    if (fs.existsSync(verFile(page.key)) || !fs.existsSync(old)) continue;
    let versions = [];
    try { versions = JSON.parse(fs.readFileSync(old, 'utf8')).versions || []; } catch {}
    const last = versions[versions.length - 1];
    if (!last || !last.doc) continue;
    const s = { versions: [], seen: versions.map((v) => v.id), asks: {}, failed: [] };
    addVersion(page, s, jsonToMd(last.doc), 'converted', 'Converted from the old dashboard');
    saveStore(page.key, s);
    console.log('[lab] converted', page.key, 'to Markdown');
  }
}

async function ensureSession(page) {
  if (await alive(page.key)) return false;
  const resume = !!transcriptPath(page.sid);
  const args = [resume ? '--resume' : '--session-id', page.sid, '-n', 'Lab · ' + page.title,
    '--append-system-prompt', systemPrompt(page), '--add-dir', PAGES_DIR, '--effort', EFFORT, ...(MODEL ? ['--model', MODEL] : []), ...EXTRA_ARGS];
  await tmux('new-session', '-d', '-s', tname(page.key), '-x', '140', '-y', '50', '-c', REPO, CLAUDE, ...args);
  return true;
}

// What is the terminal showing? ready = input box waiting; menu = a question with numbered options.
function readPane(text) {
  const lines = text.split('\n').map((l) => l.replace(/\s+$/, ''));
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  const menuAt = lines.findIndex((l) => /^\s*❯\s*1\.\s/.test(l));
  if (menuAt >= 0) {
    let start = menuAt;
    while (start > 0 && menuAt - start < 14 && !/^[\s─━╭╰│]*$/.test(lines[start - 1])) start--;
    const body = lines.slice(start, Math.min(lines.length, menuAt + 6))
      .map((l) => l.replace(/^[\s│❯]+/, '').replace(/[\s│]+$/, '')).filter(Boolean).join('\n');
    return { ready: false, menu: body, working: false };
  }
  const tail = lines.slice(-8);
  return {
    ready: tail.some((l) => /^❯(\s|$)/.test(l)),
    menu: null,
    working: /esc to interrupt/i.test(tail.join('\n')),
  };
}

// ---------- sending (one queue per page so messages never interleave) ----------
const queues = new Map();   // key -> promise chain
const pending = new Map();  // key -> { text, users } message typed but not yet in the transcript
function enqueue(key, job) {
  const next = (queues.get(key) || Promise.resolve()).then(job).catch((e) => console.error('[lab]', key, e.message));
  queues.set(key, next);
  return next;
}
async function waitReady(key, ms = 45000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const p = readPane(await pane(key));
    if (p.ready || p.menu) return p;
    await sleep(400);
  }
  return readPane(await pane(key));
}
// Attached to every message and hidden again when the chat is read back.
// The format lives in a file as well, because a resumed session does not reliably see a changed system prompt.
fs.mkdirSync(PAGES_DIR, { recursive: true });
fs.writeFileSync(FORMAT_FILE, '# Lab page format\n\n' + PAGE_FORMAT + '\n');
function reminder(page) {
  if (page.key === 'details') return '';
  return ` [Lab: the page is the file ${mdFile(page.key)}${fs.existsSync(mdFile(page.key)) ? '' : ' (not created yet)'}. Read it first (it may have been edited since), then change it directly with Edit/Write, smallest edit possible, and never print it in the chat. Format: ${FORMAT_FILE}. A quick question that needs no page change gets a plain answer.]`;
}
// "@[label]" in a message points at exact lines of the page; the hidden note tells the session which lines.
function mentionsNote(page, text, refs) {
  const base = reminder(page);
  if (!Array.isArray(refs) || !refs.length || !base) return undefined;
  const md = (loadStore(page.key).versions.slice(-1)[0] || {}).md || '';
  const lines = md.split('\n');
  const out = [];
  for (const r of refs.slice(0, 12)) {
    if (!r || typeof r.label !== 'string' || typeof r.original !== 'string' || !text.includes('@[' + r.label + ']')) continue;
    let start = r.start, end = r.end;
    if (!(Number.isInteger(start) && Number.isInteger(end) && lines.slice(start, end).join('\n') === r.original)) {
      const at = r.original ? md.indexOf(r.original) : -1;
      if (at < 0) continue; // that part is gone; leave the label as plain text
      start = md.slice(0, at).split('\n').length - 1; end = start + r.original.split('\n').length;
    }
    out.push(`@[${r.label.replace(/[\[\]]/g, '')}] = lines ${start + 1}-${end}`);
  }
  if (!out.length) return undefined;
  return base.replace(/\]$/, ` Mentions point at parts of that file: ${out.join('; ')}.]`);
}
function sendText(page, raw, hidden) {
  const text = String(raw).replace(/\s*\n\s*/g, ' ').trim().slice(0, 4000);
  if (!text) return;
  const tail = hidden == null ? reminder(page) : hidden;
  pending.set(page.key, { text, users: readTranscript(page).users, at: Date.now() });
  return enqueue(page.key, async () => {
    await ensureSession(page);
    const p = await waitReady(page.key);
    if (!p.ready) { Object.assign(pending.get(page.key) || {}, { blocked: true, hidden: tail }); return; } // a question is on screen; surfaced to the UI
    await tmux('send-keys', '-t', '=' + tname(page.key) + ':', '-l', '--', text + tail);
    await sleep(250);
    await tmux('send-keys', '-t', '=' + tname(page.key) + ':', 'Enter');
  });
}

// ---------- reading replies from Claude's transcript ----------
function readTranscript(page) {
  const out = { messages: [], users: 0, open: false, tool: '', replies: [] };
  const file = transcriptPath(page.sid);
  if (!file) return out;
  let raw = '';
  try { raw = fs.readFileSync(file, 'utf8'); } catch { return out; }
  for (const line of raw.split('\n')) {
    if (!line) continue;
    let o; try { o = JSON.parse(line); } catch { continue; }
    if (o.isSidechain || o.isMeta || !o.message) continue;
    const c = o.message.content;
    if (o.type === 'user') {
      const text = typeof c === 'string' ? c
        : Array.isArray(c) ? c.filter((b) => b.type === 'text').map((b) => b.text).join('\n') : '';
      const isResult = Array.isArray(c) && c.some((b) => b.type === 'tool_result');
      if (isResult) { out.open = true; continue; }
      if (!text.trim() || /^\s*<(command-|local-command|system-reminder|task-notification)/.test(text)) continue;
      if (/^\[Request interrupted/.test(text)) { out.open = false; out.messages.push({ from: 'bot', text: 'Stopped.' }); continue; }
      out.users++; out.open = true; out.tool = '';
      out.messages.push({ from: 'me', text: text.replace(/\s*\[Lab(?::| edit e\d+:)[\s\S]*$/, '').trim() });
    } else if (o.type === 'assistant' && Array.isArray(c)) {
      const split = splitReply(c.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim());
      let text = split.text;
      if (split.page != null || split.edit) {
        const r = { id: o.uuid, page: split.page, edit: split.edit };
        out.replies.push(r);
        if (split.edit) text = { r, text };
      }
      const tool = c.filter((b) => b.type === 'tool_use').map((b) => b.name).pop();
      if (tool) out.tool = tool;
      if (text) {
        const last = out.messages[out.messages.length - 1];
        // one bubble per turn: keep only the latest text of a turn that is still running tools
        if (last && last.from === 'bot' && last.partial) out.messages.pop();
        out.messages.push({ from: 'bot', text, partial: o.message.stop_reason !== 'end_turn' });
      }
      out.open = o.message.stop_reason !== 'end_turn';
    }
  }
  return out;
}
async function chatOf(page) {
  const t = readTranscript(page);
  const up = await alive(page.key);
  const p = up ? readPane(await pane(page.key)) : { ready: false, menu: null, working: false };
  const pend = pending.get(page.key);
  if (pend && t.users > pend.users) pending.delete(page.key);
  const waiting = pending.get(page.key);
  const store = syncPage(page, t.replies);
  const messages = t.messages.map((m) => ({ from: m.from,
    text: typeof m.text === 'string' ? m.text : m.text.r.failed ? m.text.text + ' (I could not place that edit: the part has changed since. Select it again and retry.)' : m.text.text }));
  if (waiting) messages.push({ from: 'me', text: waiting.text });
  // Busy while a message is on its way, or the turn is open and the terminal is not back at its prompt.
  const stale = waiting && Date.now() - waiting.at > 120000;
  const busy = !p.menu && ((!!waiting && !stale) || (up && t.open && (p.working || !p.ready)));
  if (!busy && page.key !== 'details') fileSync(page, store);
  const asks = Object.values(store.asks).filter((a) => Date.now() - a.at < 15 * 60000);
  const ask = busy && asks.length ? asks[asks.length - 1] : null;
  return { pageV: store.versions.length, editing: ask ? { start: ask.start, end: ask.end } : null, title: page.title, messages, busy, status: busy ? (t.tool ? 'Working · ' + t.tool : 'Working…') : '', prompt: p.menu, alive: up, tmux: tname(page.key) };
}

// ---------- http ----------
function send(res, code, body, type = 'application/json') {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'content-length': buf.length });
  res.end(buf);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let n = 0; const chunks = [];
    req.on('data', (c) => { n += c.length; if (n > 64 * 1024) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}
function cookieOf(req) {
  const m = /(?:^|;\s*)lab_s=([a-f0-9]{48})/.exec(req.headers.cookie || '');
  return m ? m[1] : '';
}
function authed(req) {
  const c = cookieOf(req);
  return !!c && Object.hasOwn(logins, c) && logins[c] > Date.now();
}
function sameOrigin(req) {
  const origin = req.headers.origin;
  return !origin || new URL(origin).host === req.headers.host;
}
async function login(req, res) {
  if (!sameOrigin(req) || !/^application\/json/.test(req.headers['content-type'] || '')) return send(res, 403, { error: 'forbidden' });
  const now = Date.now();
  if (guard.lockedUntil > now) return send(res, 429, { error: 'locked', wait: Math.ceil((guard.lockedUntil - now) / 1000) });
  const body = await readBody(req);
  const got = Buffer.from(String(body.code || '').replace(/\D/g, ''));
  const want = Buffer.from(CODE);
  if (got.length !== want.length || !timingSafeEqual(got, want)) {
    if (++guard.fails >= 5) { guard.fails = 0; guard.lockedUntil = now + 10 * 60 * 1000; }
    return send(res, 401, { error: 'wrong code' });
  }
  guard.fails = 0;
  const id = randomBytes(24).toString('hex');
  for (const k of Object.keys(logins)) if (logins[k] < now) delete logins[k];
  logins[id] = now + 30 * 24 * 3600 * 1000;
  saveLogins();
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  res.setHeader('set-cookie', `lab_s=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${30 * 24 * 3600}${secure}`);
  return send(res, 200, { ok: true });
}

// ---------- real facts about the repo for the Details page ----------
const LANGS = { js: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', jsx: 'JavaScript', ts: 'TypeScript', tsx: 'TypeScript',
  html: 'HTML', css: 'CSS', scss: 'CSS', py: 'Python', go: 'Go', rs: 'Rust', rb: 'Ruby', java: 'Java', kt: 'Kotlin', swift: 'Swift',
  sql: 'SQL', sh: 'Shell', md: 'Markdown' };
const SKIP_DIRS = new Set(['node_modules', 'data', 'coverage', 'tmp', 'vendor', '__pycache__']);
const PALETTE = ['#2F5BFF', '#FF7A1A', '#1F7A4D', '#8A5CF6', '#B4470A', '#5E6068'];
function ago(ms) {
  const m = Math.max(1, Math.round((Date.now() - ms) / 60000));
  return m < 60 ? m + 'm' : m < 1440 ? Math.round(m / 60) + 'h' : Math.round(m / 1440) + 'd';
}
let detailsCache = { at: 0, data: null };
function details() {
  if (detailsCache.data && Date.now() - detailsCache.at < 60000) return detailsCache.data;
  let files = 0, lines = 0, tests = 0; const byLang = {}; const recent = [];
  const walk = (dir, depth) => {
    let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (files > 20000) return;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (!e.name.startsWith('.') && !SKIP_DIRS.has(e.name) && depth < 12) walk(full, depth + 1); continue; }
      if (!e.isFile() || e.name.startsWith('.')) continue;
      files++;
      const rel = path.relative(REPO, full);
      if (/(^|\/)(tests?|__tests__)\/|\.(test|spec)\.[a-z]+$/.test(rel)) tests++;
      let st; try { st = fs.statSync(full); } catch { continue; }
      const lang = LANGS[path.extname(e.name).slice(1).toLowerCase()];
      if (!lang) continue;
      recent.push({ name: rel, at: st.mtimeMs });
      if (st.size > 2 << 20 || /\.min\.(js|css)$/.test(e.name)) continue;
      let n = 0; try { const buf = fs.readFileSync(full); for (let i = 0; i < buf.length; i++) if (buf[i] === 10) n++; } catch {}
      if (lang !== 'Markdown') { lines += n; byLang[lang] = (byLang[lang] || 0) + n; }
    }
  };
  walk(REPO, 0);
  const code = Object.entries(byLang).filter(([k]) => k !== 'Markdown').sort((a, b) => b[1] - a[1]);
  const total = code.reduce((s, [, n]) => s + n, 0) || 1;
  const top = code.slice(0, 5);
  const rest = code.slice(5).reduce((s, [, n]) => s + n, 0);
  if (rest) top.push(['Other', rest]);
  let deps = [];
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
    deps = Object.entries({ ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) }).map(([name, version]) => ({ name, version: String(version) }));
  } catch {}
  let changes = [];
  try {
    const out = execFileSync('git', ['-C', REPO, 'log', '-6', '--format=%h\t%s\t%ct'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    changes = out.trim().split('\n').filter(Boolean).map((l) => { const [id, text, t] = l.split('\t'); return { id, text, when: ago(Number(t) * 1000) }; });
  } catch {}
  if (!changes.length) changes = recent.sort((a, b) => b.at - a.at).slice(0, 6).map((r) => ({ id: '', text: r.name, when: ago(r.at) }));
  const data = {
    files, lines, tests,
    languages: top.map(([name, n], i) => ({ name, pct: Math.max(1, Math.round((n / total) * 100)), color: PALETTE[i % PALETTE.length] })),
    deps, changes, changesFromGit: changes.some((c) => c.id),
  };
  detailsCache = { at: Date.now(), data };
  return data;
}

function branch() {
  try { return execFileSync('git', ['-C', REPO, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return 'no git'; }
}
const pageList = () => Object.values(state.pages).map((p) => ({ key: p.key, title: p.title, kind: p.kind, tmux: tname(p.key), hidden: !!p.hidden }));

async function api(req, res, url) {
  if (req.method === 'POST' && url.pathname === '/api/login') return login(req, res);
  if (!authed(req)) return send(res, 401, { error: 'code required' });
  // Cross-site pages must not be able to drive the sessions: only same-origin JSON calls are accepted.
  if (req.method !== 'GET') {
    if (!sameOrigin(req)) return send(res, 403, { error: 'cross-origin' });
    if (!/^application\/json/.test(req.headers['content-type'] || '')) return send(res, 415, { error: 'json only' });
  }
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // after "api"
  if (req.method === 'GET' && parts[0] === 'state') {
    return send(res, 200, { repo: path.basename(REPO), repoPath: REPO, branch: branch(), pages: pageList() });
  }
  if (req.method === 'GET' && parts[0] === 'details') return send(res, 200, details());
  if (parts[0] !== 'pages') return send(res, 404, { error: 'not found' });

  if (req.method === 'POST' && parts.length === 1) { // new page = new tmux session
    const key = 'p' + state.next++;
    const page = state.pages[key] = { key, title: 'Untitled page', kind: 'blank', sid: randomUUID() };
    saveState();
    await ensureSession(page);
    return send(res, 200, { key, title: page.title, kind: page.kind, tmux: tname(key) });
  }
  const page = state.pages[parts[1]];
  if (!page) return send(res, 404, { error: 'no such page' });

  if (req.method === 'GET' && parts[2] === 'chat') return send(res, 200, await chatOf(page));
  if (req.method === 'GET' && parts[2] === 'page') { // the page's Markdown; ?v=N for an older saved version
    const st = loadStore(page.key);
    const n = st.versions.length;
    if (!n) return send(res, 200, { count: 0 });
    const v = Math.min(n, Math.max(1, Number(url.searchParams.get('v')) || n));
    const ver = st.versions[v - 1];
    return send(res, 200, { count: n, v, at: ver.at, source: ver.source, note: ver.note, md: ver.md, file: mdFile(page.key), comments: loadComments(page.key).filter((c) => !c.resolved) });
  }
  if (req.method === 'POST' && (parts[2] === 'edit' || parts[2] === 'ask')) { // change one selected part
    const body = await readBody(req);
    const st = loadStore(page.key);
    const n = st.versions.length;
    const ask = { start: body.start, end: body.end, original: typeof body.original === 'string' ? body.original : '' };
    if (!n || body.v !== n) return send(res, 409, { error: 'The page changed. Reload it and select the part again.' });
    const lines = st.versions[n - 1].md.split('\n');
    if (!Number.isInteger(ask.start) || !Number.isInteger(ask.end) || ask.start < 0 || ask.end <= ask.start || ask.end > lines.length ||
        lines.slice(ask.start, ask.end).join('\n') !== ask.original) return send(res, 409, { error: 'That part has changed. Select it again.' });
    if (parts[2] === 'edit') {
      const md = splice(st, ask, String(body.text || '').slice(0, 60000));
      if (md == null) return send(res, 409, { error: 'Could not place the edit.' });
      addVersion(page, st, md, 'you', 'Edited by you');
      saveStore(page.key, st);
      return send(res, 200, { ok: true, count: st.versions.length });
    }
    const instruction = String(body.instruction || '').replace(/\s+/g, ' ').trim().slice(0, 1000);
    if (!instruction) return send(res, 400, { error: 'Say what should change.' });
    const id = 'e' + Date.now();
    st.asks[id] = { ...ask, instruction, at: Date.now() };
    saveStore(page.key, st);
    const sel = String(body.selection || '').replace(/\s+/g, ' ').trim().slice(0, 400);
    fs.writeFileSync(excerptFile(page.key), ask.original + '\n' + (sel ? '\n<!-- the user highlighted: ' + sel.replace(/-->/g, '') + ' -->\n' : ''));
    const snippet = (sel || ask.original.replace(/^[\s>#*\-+|`\d.)]+/gm, ' ')).replace(/\s+/g, ' ').trim();
    const label = snippet.length > 48 ? snippet.slice(0, 47) + '…' : snippet;
    const hidden = ` [Lab edit ${id}: change only lines ${ask.start + 1}-${ask.end} of the page ${mdFile(page.key)}; that part alone is in ${excerptFile(page.key)}${sel ? ', and the user highlighted the words quoted above' : ''}. ` +
      `Reply with one short sentence, then the replacement Markdown for just that part between <<<LAB-EDIT ${id} and LAB-EDIT>>> lines. Do not resend the whole page. Format: ${FORMAT_FILE}.]`;
    sendText(page, `Edit “${label}”: ${instruction}`, hidden);
    return send(res, 200, { ok: true, id });
  }
  if (req.method === 'POST' && parts[2] === 'send') {
    const body = await readBody(req);
    if (typeof body.title === 'string' && body.title.trim() && !page.named && !['arch', 'details'].includes(page.key)) {
      page.title = body.title.trim().slice(0, 60); page.kind = 'live'; saveState();
    }
    sendText(page, body.text || '', mentionsNote(page, String(body.text || ''), body.refs));
    return send(res, 200, { ok: true });
  }
  if (req.method === 'POST' && parts[2] === 'key') { // answer a question the terminal is showing
    const body = await readBody(req);
    const keys = { yes: 'Enter', no: 'Escape', stop: 'Escape' };
    if (!keys[body.key] || !(await alive(page.key))) return send(res, 400, { error: 'bad key' });
    await tmux('send-keys', '-t', '=' + tname(page.key) + ':', keys[body.key]);
    const pend = pending.get(page.key);
    if (pend && pend.blocked) { pending.delete(page.key); if (body.key === 'yes') sendText(page, pend.text, pend.hidden); }
    return send(res, 200, { ok: true });
  }
  if (req.method === 'POST' && parts[2] === 'comments') { // a comment pinned to one part of the page, optionally sent to Lab
    const body = await readBody(req);
    const list = loadComments(page.key);
    let c;
    if (parts[3]) {
      c = list.find((x) => x.id === parts[3]);
      if (!c) return send(res, 404, { error: 'no such comment' });
      if (body.resolve) c.resolved = new Date().toISOString();
    } else {
      const text = String(body.text || '').replace(/\r\n?/g, '\n').trim().slice(0, 2000);
      const label = String(body.label || '').replace(/[\[\]]/g, '').slice(0, 80);
      if (!text || !label || typeof body.original !== 'string') return send(res, 400, { error: 'empty comment' });
      c = { id: 'c' + Date.now().toString(36), label, start: body.start, end: body.end, original: body.original.slice(0, 20000), text, at: new Date().toISOString() };
      list.push(c);
    }
    if (body.send && !c.sent && !c.resolved) {
      const msg = `Comment on @[${c.label}]: ${c.text}`;
      sendText(page, msg, mentionsNote(page, msg, [c]));
      c.sent = new Date().toISOString();
    }
    saveComments(page.key, list);
    return send(res, 200, { ok: true, comment: c });
  }
  if (req.method === 'POST' && parts[2] === 'rename') { // the user's own name for the tab; Lab stops renaming it
    const body = await readBody(req);
    const title = String(body.title || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!title) return send(res, 400, { error: 'empty name' });
    page.title = title; page.named = true;
    if (page.kind === 'blank') page.kind = 'live';
    saveState();
    return send(res, 200, { ok: true, title });
  }
  if (req.method === 'POST' && parts[2] === 'restore' && page.hidden) { // bring back a removed built-in page, fresh
    delete page.hidden; delete page.named; page.title = page.key === 'arch' ? 'Architecture' : 'Details'; saveState();
    return send(res, 200, { ok: true });
  }
  if (req.method === 'DELETE' && parts.length === 2) {
    const builtin = ['arch', 'details'].includes(page.key);
    if (builtin && Object.values(state.pages).filter((p) => !p.hidden).length <= 1) return send(res, 400, { error: 'Lab needs at least one page.' });
    if (await alive(page.key)) await tmux('kill-session', '-t', '=' + tname(page.key));
    // Not destroyed: the page's files and its chat id go to data/pages/trash, so a deleted page can be brought back by hand.
    const trash = path.join(PAGES_DIR, 'trash', page.key + '-' + Date.now());
    fs.mkdirSync(trash, { recursive: true });
    for (const f of [mdFile(page.key), verFile(page.key), excerptFile(page.key), commentsFile(page.key), path.join(PAGES_DIR, page.key + '.json')]) {
      if (fs.existsSync(f)) fs.renameSync(f, path.join(trash, path.basename(f)));
    }
    fs.writeFileSync(path.join(trash, 'page.json'), JSON.stringify(page, null, 1));
    pending.delete(page.key);
    if (builtin) { page.hidden = true; page.sid = randomUUID(); } // built-ins are hidden, and start a fresh chat when restored
    else delete state.pages[page.key];
    saveState();
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: 'not found' });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET') return send(res, 405, 'method not allowed', 'text/plain');
    if (!authed(req)) { // locked: the only thing anyone gets is the code screen
      if (url.pathname !== '/') return send(res, 404, 'not found', 'text/plain');
      return send(res, 200, await fsp.readFile(path.join(PUBLIC, 'lock.html')), 'text/html; charset=utf-8');
    }
    if (url.pathname === '/' || url.pathname === '/index.html') {
      return send(res, 200, await fsp.readFile(path.join(PUBLIC, 'index.html')), 'text/html; charset=utf-8');
    }
    if (url.pathname === '/lab-dash.js' || url.pathname === '/lab-md.js') return send(res, 200, await fsp.readFile(path.join(PUBLIC, url.pathname.slice(1))), 'text/javascript; charset=utf-8');
    const id = url.pathname.slice(1);
    if (Object.hasOwn(MIME, id)) return send(res, 200, await fsp.readFile(path.join(PUBLIC, 'assets', id)), MIME[id]);
    return send(res, 404, 'not found', 'text/plain');
  } catch (e) {
    console.error('[lab]', e);
    if (!res.headersSent) send(res, 500, { error: String(e.message || e) });
  }
});
migrate();
server.listen(PORT, HOST, () => {
  console.log(`Lab bridge  http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  console.log(`repo        ${REPO}`);
  console.log(`sessions    tmux attach -t ${PREFIX}<page>   (${Object.keys(state.pages).map(tname).join(', ')})`);
  console.log(`entry code  stored in ${CODE_FILE}`);
});
