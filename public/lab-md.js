// Lab Markdown pages: renders a page's Markdown and lets the user select any part of it to edit
// by hand or to have Lab rewrite. Every rendered block remembers the source lines it came from
// (data-s = first line, data-e = line after the last), so an edit lands at exactly that place.
// Everything is built with DOM nodes and textContent: page text can never inject markup.
(function () {
  var C = { ink: '#15161A', soft: '#5E6068', mid: '#3F4148', line: '#E3E1DA', line2: '#D6D3CA', bg: '#F3F2EE', chip: '#F7F6F2',
    blue: '#2F5BFF', blueBg: '#E6ECFF', blueLine: '#B9C8FF', green: '#1F7A4D', greenBg: '#E3F2EA', greenLine: '#B9DCC8',
    orange: '#B4470A', orangeBg: '#FFF1E8', orangeLine: '#F2C9B0' };
  var MONO = "'JetBrains Mono', ui-monospace, monospace";
  var HEAD = "'Space Grotesk', sans-serif";

  function el(tag, style, kids) {
    var n = document.createElement(tag);
    if (style) n.style.cssText = style;
    (Array.isArray(kids) ? kids : kids == null ? [] : [kids]).forEach(function (k) {
      if (k == null || k === false) return;
      n.appendChild(typeof k === 'object' ? k : document.createTextNode(String(k)));
    });
    return n;
  }

  // ---------- block parser (a practical subset of CommonMark + GFM tables and callouts) ----------
  var LIST = /^( {0,3})([-*+]|\d{1,9}[.)])([ \t]+|$)(.*)$/;
  var FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w+-]*)/;
  var HR = /^ {0,3}([-*_])( *\1){2,} *$/;
  var DELIM = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
  function blank(l) { return /^\s*$/.test(l); }
  var DROP = /^ {0,3}:::\s*(dropdown|tabs|columns)\s*$/i, DROP_END = /^ {0,3}:::\s*$/, OPTION = /^ {0,3}===\s+(.+?)\s*$/;
  function startsBlock(l) { return DROP.test(l) || FENCE.test(l) || /^ {0,3}#{1,6}(\s|$)/.test(l) || /^ {0,3}>/.test(l) || LIST.test(l) || HR.test(l); }
  function cells(l) {
    var t = l.trim().replace(/^\|/, '').replace(/\|$/, ''), out = [], cur = '';
    for (var i = 0; i < t.length; i++) {
      if (t[i] === '\\' && t[i + 1] === '|') { cur += '|'; i++; } else if (t[i] === '|') { out.push(cur.trim()); cur = ''; } else cur += t[i];
    }
    out.push(cur.trim());
    return out;
  }
  function parseLines(L, off) {
    var out = [], i = 0, m, j;
    while (i < L.length) {
      var line = L[i];
      if (blank(line)) { i++; continue; }
      if ((m = FENCE.exec(line))) {
        var close = new RegExp('^ {0,3}' + (m[1][0] === '`' ? '`' : '~') + '{' + m[1].length + ',}\\s*$'), body = [];
        j = i + 1;
        while (j < L.length && !close.test(L[j])) { body.push(L[j]); j++; }
        var lang = m[2].toLowerCase();
        out.push({ type: lang === 'diagram' ? 'diagram' : 'code', lang: lang, text: body.join('\n'), s: off + i, e: off + Math.min(j + 1, L.length) });
        i = j + 1; continue;
      }
      if (DROP.test(line)) { // :::dropdown (or :::columns)  === Option  ...  :::
        var kind = DROP.exec(line)[1].toLowerCase(), panes = [], pane = null, k = i + 1;
        while (k < L.length && !DROP_END.test(L[k])) {
          var om = OPTION.exec(L[k]);
          if (om) { pane = { label: om[1], lines: [], s: off + k, first: k + 1 }; panes.push(pane); }
          else if (pane) pane.lines.push(L[k]);
          k++;
        }
        panes.forEach(function (p, n) {
          p.e = n + 1 < panes.length ? panes[n + 1].s : off + k;
          p.kids = parseLines(p.lines, off + p.first);
        });
        out.push({ type: kind === 'columns' ? 'cols' : 'drop', panes: panes, s: off + i, e: off + Math.min(k + 1, L.length) });
        i = k + 1; continue;
      }
      if ((m = /^ {0,3}(#{1,6})(?:\s+(.*?))?\s*#*\s*$/.exec(line))) { out.push({ type: 'h', level: m[1].length, text: m[2] || '', s: off + i, e: off + i + 1 }); i++; continue; }
      if (HR.test(line)) { out.push({ type: 'hr', s: off + i, e: off + i + 1 }); i++; continue; }
      if (line.indexOf('|') >= 0 && i + 1 < L.length && L[i + 1].indexOf('-') >= 0 && DELIM.test(L[i + 1])) {
        var head = cells(line), align = cells(L[i + 1]).map(function (a) { return /^:-+:$/.test(a) ? 'center' : /-:$/.test(a) ? 'right' : 'left'; }), rows = [];
        j = i + 2;
        while (j < L.length && !blank(L[j]) && L[j].indexOf('|') >= 0) { rows.push({ cells: cells(L[j]), s: off + j, e: off + j + 1 }); j++; }
        out.push({ type: 'table', head: head, align: align, rows: rows, hs: off + i, s: off + i, e: off + j }); i = j; continue;
      }
      if (/^ {0,3}>/.test(line)) {
        var inner = []; j = i;
        while (j < L.length && /^ {0,3}>/.test(L[j])) { inner.push(L[j].replace(/^ {0,3}> ?/, '')); j++; }
        var km = /^\s*\[!(NOTE|TIP|WARNING|IMPORTANT|CAUTION)\]\s*(.*)$/i.exec(inner[0] || ''), kind = null;
        if (km) { kind = km[1].toUpperCase(); inner[0] = km[2]; }
        out.push({ type: 'quote', kind: kind, kids: parseLines(inner, off + i), s: off + i, e: off + j }); i = j; continue;
      }
      if (LIST.test(line)) { var r = parseList(L, i, off); out.push(r.node); i = r.next; continue; }
      var buf = []; j = i;
      while (j < L.length && !blank(L[j]) && !(j > i && startsBlock(L[j]))) { buf.push(L[j]); j++; }
      out.push({ type: 'p', text: buf.join('\n'), s: off + i, e: off + j }); i = j;
    }
    return out;
  }
  function parseList(L, i, off) {
    var m = LIST.exec(L[i]), ordered = /\d/.test(m[2]), base = m[1].length, items = [], j = i, loose = false;
    var start = ordered ? parseInt(m[2], 10) : 1;
    while (j < L.length) {
      m = LIST.exec(L[j]);
      if (!m || m[1].length !== base || /\d/.test(m[2]) !== ordered) break;
      var ci = base + m[2].length + Math.max(1, Math.min(m[3].length, 4));
      var first = m[4], task = null, tm = /^\[([ xX])\]\s+(.*)$/.exec(first);
      if (tm) { task = tm[1] !== ' '; first = tm[2]; }
      var body = [first], k = j + 1;
      while (k < L.length) {
        var l = L[k];
        if (blank(l)) { body.push(''); k++; continue; }
        var ind = l.match(/^ */)[0].length;
        if (ind > base) { body.push(l.slice(Math.min(ind, ci))); k++; continue; }
        if (body[body.length - 1] !== '' && !startsBlock(l)) { body.push(l.trim()); k++; continue; } // lazy continuation
        break;
      }
      var end = k;
      while (body.length > 1 && body[body.length - 1] === '') { body.pop(); end--; }
      if (end < k && k < L.length && LIST.test(L[k])) loose = true;
      items.push({ type: 'li', task: task, kids: parseLines(body, off + j), s: off + j, e: off + end });
      j = k;
      if (end < k && !(k < L.length && LIST.test(L[k]))) break;
    }
    var e = items.length ? items[items.length - 1].e : off + i + 1;
    return { node: { type: 'list', ordered: ordered, start: start, loose: loose, items: items, s: off + i, e: e }, next: j };
  }

  // ---------- inline: `code`, **bold**, *italic*, ~~strike~~, [links](url), \escapes ----------
  var INLINE = /(`+)([\s\S]*?[^`])\1(?!`)|\*\*([\s\S]+?)\*\*|__([^_][\s\S]*?)__|~~([\s\S]+?)~~|\*([^*\s](?:[\s\S]*?[^*\s])?)\*|\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|\\([\\`*_{}\[\]()#+\-.!~|>])|<(https?:\/\/[^>\s]+)>/g;
  function inline(text, parent) {
    text = String(text || '').replace(/ {2,}\n/g, ' ').replace(/\n/g, ' ');
    var re = new RegExp(INLINE.source, 'g'), last = 0, m;
    function plain(t) {
      t.split(' ').forEach(function (part, i) { if (i) parent.appendChild(el('br')); if (part) parent.appendChild(document.createTextNode(part)); });
    }
    while ((m = re.exec(text))) {
      if (m.index > last) plain(text.slice(last, m.index));
      last = re.lastIndex;
      if (m[1]) parent.appendChild(el('code', 'font-family:' + MONO + ';font-size:.86em;background:' + C.chip + ';border:1px solid ' + C.line + ';border-radius:6px;padding:1px 5px;overflow-wrap:anywhere', m[2].replace(/^ (.*) $/, '$1')));
      else if (m[3] || m[4]) inline(m[3] || m[4], parent.appendChild(el('strong', 'font-weight:650;color:' + C.ink)));
      else if (m[5]) inline(m[5], parent.appendChild(el('s', 'opacity:.7')));
      else if (m[6]) inline(m[6], parent.appendChild(el('em')));
      else if (m[7]) {
        var href = m[8];
        if (/^(https?:|mailto:|#)/i.test(href)) {
          var a = el('a', 'color:' + C.blue + ';text-decoration:underline;text-underline-offset:2px;overflow-wrap:anywhere');
          a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
          inline(m[7], a); parent.appendChild(a);
        } else inline(m[7], parent);
      } else if (m[9]) parent.appendChild(document.createTextNode(m[9]));
      else if (m[10]) { var b = el('a', 'color:' + C.blue + ';overflow-wrap:anywhere', m[10]); b.href = m[10]; b.target = '_blank'; b.rel = 'noopener noreferrer'; parent.appendChild(b); }
    }
    if (last < text.length) plain(text.slice(last));
    return parent;
  }

  // ---------- rendering ----------
  function mark(node, n) { node.setAttribute('data-s', n.s); node.setAttribute('data-e', n.e); return node; }
  var CALLOUT = {
    NOTE: [C.blueBg, C.blueLine, C.blue, 'Note'], IMPORTANT: [C.blueBg, C.blueLine, C.blue, 'Important'],
    TIP: [C.greenBg, C.greenLine, C.green, 'Tip'], WARNING: [C.orangeBg, C.orangeLine, C.orange, 'Warning'], CAUTION: [C.orangeBg, C.orangeLine, C.orange, 'Caution']
  };
  function diagram(n) {
    var nodes = {}, order = [], edges = [];
    function node(label) {
      label = label.replace(/[*`]/g, '').trim();
      var id = label.toLowerCase();
      if (!nodes[id]) { nodes[id] = { id: id, label: label, note: '' }; order.push(id); }
      return id;
    }
    n.text.split('\n').forEach(function (line) {
      var t = line.trim(), m;
      if (!t || /^(%%|\/\/|#)/.test(t)) return;
      var eq = t.search(/\s=\s/), ar = t.search(/-+>/);
      if (eq >= 0 && (ar < 0 || eq < ar)) { m = /^(.+?)\s+=\s+(.+)$/.exec(t); nodes[node(m[1])].note = m[2].trim(); return; } // "Part = note", even if the note has an arrow
      if ((m = /^(.+?)\s*-+>\s*(.+?)(?:\s*:\s*(.+))?$/.exec(t))) edges.push({ from: node(m[1]), to: node(m[2]), label: (m[3] || '').trim() });
      else if ((m = /^(.+?)\s*=\s*(.+)$/.exec(t))) nodes[node(m[1])].note = m[2].trim();
      else node(t);
    });
    var box = el('div', 'margin:6px 0');
    if (window.LabDash && window.LabDash.diagram && order.length) {
      box.appendChild(window.LabDash.diagram({ title: 'Diagram', nodes: order.map(function (k) { return nodes[k]; }), edges: edges }));
    } else box.appendChild(code({ lang: 'diagram', text: n.text }));
    return box;
  }
  function code(n) {
    var pre = el('pre', 'margin:0;font-family:' + MONO + ';font-size:12.5px;line-height:1.55;background:#15161A;color:#F3F2EE;border-radius:12px;padding:12px 14px;overflow-x:auto;white-space:pre', n.text);
    if (!n.lang) return pre;
    return el('div', 'position:relative', [el('span', 'position:absolute;top:6px;right:10px;font-family:' + MONO + ';font-size:10px;color:#8A8C93;text-transform:uppercase;letter-spacing:.06em', n.lang), pre]);
  }
  function block(n, depth, ctx) {
    var node;
    if (n.type === 'h') {
      if (n.level === 1 && n.s === ctx.firstLine) {
        ctx.title = n.text;
        node = el('h1', 'margin:0 0 2px;font-family:' + HEAD + ';font-size:24px;line-height:1.2;font-weight:700;letter-spacing:-.01em');
      } else {
        var size = [0, 22, 19, 16, 15, 14, 13][n.level];
        node = el('h' + Math.min(6, n.level + (n.level === 1 ? 0 : 0)), 'margin:' + (n.level <= 2 ? '22px' : '16px') + ' 0 4px;font-family:' + HEAD + ';font-size:' + size + 'px;line-height:1.25;font-weight:' + (n.level <= 3 ? 650 : 600) +
          (n.level === 2 ? ';padding-bottom:6px;border-bottom:1px solid ' + C.line : ''));
      }
      inline(n.text, node);
    } else if (n.type === 'p') {
      node = inline(n.text, el('p', 'margin:0;overflow-wrap:anywhere'));
    } else if (n.type === 'hr') {
      node = el('hr', 'border:none;border-top:1px solid ' + C.line + ';margin:18px 0');
    } else if (n.type === 'code') {
      node = code(n);
    } else if (n.type === 'diagram') {
      node = diagram(n);
    } else if (n.type === 'list') {
      node = el(n.ordered ? 'ol' : 'ul', 'margin:0;padding-left:' + (n.ordered ? '26px' : '22px') + ';display:flex;flex-direction:column;gap:' + (n.loose ? '10px' : '4px'));
      if (n.ordered && n.start !== 1) node.start = n.start;
      n.items.forEach(function (it) {
        var li = el('li', 'padding-left:2px' + (it.task != null ? ';list-style:none;margin-left:-20px' : ''));
        var wrap = el('div', 'display:flex;flex-direction:column;gap:6px;min-width:0');
        it.kids.forEach(function (k) { wrap.appendChild(block(k, depth + 1, ctx)); });
        if (it.task != null) {
          var box = el('span', 'flex-shrink:0;width:16px;height:16px;margin-top:3px;border-radius:5px;border:1.5px solid ' + (it.task ? C.green : C.line2) + ';background:' + (it.task ? C.green : '#fff') + ';color:#fff;font-size:11px;line-height:13px;text-align:center', it.task ? '✓' : '');
          li.appendChild(el('div', 'display:flex;gap:8px;align-items:flex-start', [box, wrap]));
        } else li.appendChild(wrap);
        node.appendChild(mark(li, it));
      });
    } else if (n.type === 'quote') {
      var c = CALLOUT[n.kind];
      node = el('div', 'border-radius:12px;padding:10px 14px;display:flex;flex-direction:column;gap:6px;' +
        (c ? 'background:' + c[0] + ';border:1px solid ' + c[1] : 'border-left:3px solid ' + C.line2 + ';color:' + C.mid + ';border-radius:0;padding:2px 0 2px 14px'));
      if (c) node.appendChild(el('span', 'font-family:' + MONO + ';font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:' + c[2] + ';font-weight:600', c[3]));
      n.kids.forEach(function (k) { node.appendChild(block(k, depth + 1, ctx)); });
    } else if (n.type === 'table') {
      var t = el('table', 'border-collapse:collapse;width:100%;font-size:13.5px;line-height:1.45');
      var thead = el('thead'), htr = mark(el('tr'), { s: n.hs, e: n.hs + 2 });
      n.head.forEach(function (h, i) { htr.appendChild(inline(h, el('th', 'text-align:' + n.align[i] + ';padding:8px 10px;border-bottom:1.5px solid ' + C.line2 + ';font-weight:600;white-space:nowrap;background:' + C.chip))); });
      thead.appendChild(htr); t.appendChild(thead);
      var tb = el('tbody');
      n.rows.forEach(function (r) {
        var tr = mark(el('tr'), r);
        n.head.forEach(function (_, i) { tr.appendChild(inline(r.cells[i] || '', el('td', 'text-align:' + n.align[i] + ';padding:8px 10px;border-bottom:1px solid ' + C.line + ';vertical-align:top;overflow-wrap:anywhere;min-width:72px'))); });
        tb.appendChild(tr);
      });
      t.appendChild(tb);
      node = el('div', 'overflow-x:auto;border:1px solid ' + C.line + ';border-radius:12px;background:#fff', t);
    } else if (n.type === 'cols') { // side by side on wide screens, stacked on phones
      node = el('div', 'display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,360px),1fr));gap:16px;align-items:start');
      node.className = 'lab-cols';
      n.panes.forEach(function (p) {
        var col = mark(el('div', 'display:flex;flex-direction:column;gap:12px;min-width:0'), p);
        if (p.label) col.appendChild(el('div', 'font-family:' + MONO + ';font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:' + C.soft + ';font-weight:600', p.label));
        p.kids.forEach(function (k) { col.appendChild(block(k, depth + 1, ctx)); });
        node.appendChild(col);
      });
    } else if (n.type === 'drop') {
      var id = n.panes.map(function (p) { return p.label; }).join('|');
      var chosen = Math.min(n.panes.length - 1, Math.max(0, dropChoice[id] || 0));
      node = el('div', 'border:1px solid ' + C.line + ';border-radius:14px;padding:12px 14px 14px;display:flex;flex-direction:column;gap:12px;background:#fff');
      var sel = el('select', 'align-self:flex-start;max-width:100%;height:38px;padding:0 34px 0 12px;border-radius:19px;border:1px solid ' + C.line2 + ';background:' + C.chip + ' url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2712%27 height=%2712%27 viewBox=%270 0 24 24%27 fill=%27none%27 stroke=%27%2315161A%27 stroke-width=%273%27 stroke-linecap=%27round%27%3E%3Cpath d=%27m6 9 6 6 6-6%27/%3E%3C/svg%3E") no-repeat right 12px center;-webkit-appearance:none;appearance:none;font:inherit;font-size:14px;font-weight:600;color:' + C.ink + ';cursor:pointer');
      sel.setAttribute('aria-label', 'Choose what to show');
      var bodies = n.panes.map(function (p, i) {
        sel.appendChild(el('option', '', p.label)).value = String(i);
        var b = mark(el('div', 'display:' + (i === chosen ? 'flex' : 'none') + ';flex-direction:column;gap:12px;min-width:0'), p);
        p.kids.forEach(function (k) { b.appendChild(block(k, depth + 1, ctx)); });
        return b;
      });
      sel.value = String(chosen);
      sel.onchange = function () {
        dropChoice[id] = Number(sel.value);
        bodies.forEach(function (b, i) { b.style.display = i === dropChoice[id] ? 'flex' : 'none'; });
      };
      node.appendChild(sel);
      bodies.forEach(function (b) { node.appendChild(b); });
    } else node = el('div', '', '');
    return mark(node, n);
  }

  // ---------- selection + editing ----------
  var dropChoice = {}; // which option each dropdown shows, kept across re-renders
  var cur = null; // the page on screen: { art, root, model, on, sel, mode }
  function busy() { return !!(cur && cur.mode) || !!pop; }
  function css() {
    if (document.getElementById('lab-md-css')) return;
    var st = document.createElement('style');
    st.id = 'lab-md-css';
    st.textContent =
      '.lab-md [data-s]{border-radius:6px;transition:background .12s,box-shadow .12s;scroll-margin:80px}' +
      '.lab-md .lab-on{background:' + C.blueBg + ' !important;box-shadow:0 0 0 3px ' + C.blueBg + ',0 0 0 4.5px ' + C.blue + '}' +
      '.lab-md tr.lab-on td,.lab-md tr.lab-on th{background:' + C.blueBg + '}' +
      '.lab-md .lab-wait{background:repeating-linear-gradient(135deg,' + C.blueBg + ' 0 10px,#fff 10px 20px) !important;box-shadow:0 0 0 2px ' + C.blueLine + ';animation:labwait 1.2s linear infinite;background-size:28px 28px}' +
      '@keyframes labwait{to{background-position:28px 0}}' +
      '@media (hover:hover){.lab-md p[data-s]:hover,.lab-md h2[data-s]:hover,.lab-md h3[data-s]:hover,.lab-md h4[data-s]:hover,.lab-md tbody tr[data-s]:hover td{background:rgba(47,91,255,.05);cursor:pointer}}' +
      '.lab-md li::marker{color:' + C.soft + '}' +
      '.lab-picking .lab-md [data-s]{cursor:crosshair}' +
      '.lab-picking .lab-md p[data-s],.lab-picking .lab-md li[data-s],.lab-picking .lab-md h2[data-s],.lab-picking .lab-md h3[data-s],.lab-picking .lab-md h4[data-s],.lab-picking .lab-md tr[data-s],.lab-picking .lab-md div[data-s]{outline:1.5px dashed ' + C.blueLine + ';outline-offset:2px}' +
      '.lab-picking .lab-md .lab-near{outline:2px solid ' + C.blue + ' !important;background:' + C.blueBg + ' !important}' +
      '.lab-picking main{cursor:crosshair}';
    document.head.appendChild(st);
  }
  function range(node) { return [Number(node.getAttribute('data-s')), Number(node.getAttribute('data-e'))]; }
  function blockOf(n) {
    while (n && cur && n !== cur.art) { if (n.nodeType === 1 && n.hasAttribute('data-s')) return n; n = n.parentNode; }
    return null;
  }
  function clearMarks() { if (cur) Array.prototype.forEach.call(cur.art.querySelectorAll('.lab-on'), function (x) { x.classList.remove('lab-on'); }); }
  function close() {
    if (!cur) return;
    clearMarks();
    if (cur.bar && cur.bar.parentNode) cur.bar.parentNode.removeChild(cur.bar);
    cur.sel = null; cur.mode = null; cur.bar = null;
  }
  // Top-level blocks inside [s, e): what gets the highlight.
  function within(s, e) {
    return Array.prototype.filter.call(cur.art.querySelectorAll('[data-s]'), function (x) {
      var r = range(x);
      if (r[0] < s || r[1] > e) return false;
      var p = x.parentNode;
      while (p && p !== cur.art) { if (p.nodeType === 1 && p.hasAttribute('data-s')) { var q = range(p); if (q[0] >= s && q[1] <= e) return false; } p = p.parentNode; }
      return true;
    });
  }
  function pick(a, b, text) {
    var ra = range(a), rb = range(b), s = Math.min(ra[0], rb[0]), e = Math.max(ra[1], rb[1]);
    var lines = cur.model.md.split('\n');
    while (e > s + 1 && /^\s*$/.test(lines[e - 1])) e--;
    close();
    cur.sel = { s: s, e: e, text: (text || '').trim(), original: lines.slice(s, e).join('\n') };
    var hit = within(s, e);
    if (!hit.length) hit = [a];
    hit.forEach(function (x) { x.classList.add('lab-on'); });
    cur.anchor = hit[hit.length - 1];
    showBar('menu');
  }
  function fromSelection() {
    if (!cur || cur.mode === 'edit' || cur.mode === 'ask') return;
    var s = window.getSelection();
    if (!s || s.isCollapsed || !s.rangeCount) return;
    var a = blockOf(s.anchorNode), b = blockOf(s.focusNode);
    if (!a || !b) return;
    var text = s.toString();
    if (cur.sel && cur.sel.text === text.trim()) return;
    pick(a, b, text);
  }
  var selTimer = null;
  document.addEventListener('selectionchange', function () {
    clearTimeout(selTimer);
    selTimer = setTimeout(fromSelection, 350);
  });
  function btn(label, primary, fn) {
    var b = el('button', 'height:36px;padding:0 14px;border-radius:18px;font-size:13px;font-weight:600;white-space:nowrap;display:inline-flex;align-items:center;gap:6px;' +
      (primary ? 'border:none;background:' + C.blue + ';color:#fff' : 'border:1px solid ' + C.line2 + ';background:#fff;color:' + C.ink), label);
    b.type = 'button';
    b.onclick = function (e) { e.stopPropagation(); fn(e); };
    return b;
  }
  function place() {
    if (!cur || !cur.bar || !cur.anchor) return;
    var rr = cur.root.getBoundingClientRect(), ar = cur.anchor.getBoundingClientRect();
    cur.bar.style.top = Math.round(ar.bottom - rr.top + 10) + 'px';
  }
  function showBar(mode) {
    if (cur.bar && cur.bar.parentNode) cur.bar.parentNode.removeChild(cur.bar);
    cur.mode = mode === 'menu' ? null : mode;
    var sel = cur.sel, m = cur.model;
    var bar = el('div', 'position:absolute;left:0;right:0;z-index:6;background:#fff;border:1px solid ' + C.line2 + ';border-radius:16px;box-shadow:0 10px 30px rgba(21,22,26,.16);padding:10px;display:flex;flex-direction:column;gap:8px');
    bar.addEventListener('click', function (e) { e.stopPropagation(); });
    var where = 'Line' + (sel.e - sel.s > 1 ? 's ' + (sel.s + 1) + '–' + sel.e : ' ' + (sel.s + 1));
    var label = el('span', 'font-family:' + MONO + ';font-size:11px;color:' + C.soft + ';flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap', where + (sel.text ? ' · “' + sel.text.replace(/\s+/g, ' ').slice(0, 60) + '”' : ''));
    if (mode === 'menu') {
      var row = el('div', 'display:flex;align-items:center;gap:8px;flex-wrap:wrap');
      if (!m.editable) {
        row.appendChild(el('span', 'font-size:13px;color:' + C.orange + ';flex:1', 'This is an older version. Go to the latest one to edit.'));
      } else {
        row.appendChild(btn('✎ Edit', false, function () { showBar('edit'); }));
        row.appendChild(btn('✦ Ask Lab', true, function () { showBar('ask'); }));
        if (cur.on.mention) row.appendChild(btn('@ Mention', false, function () { var m = refOf(sel); close(); cur.on.mention(m); }));
      }
      row.appendChild(label);
      var x = btn('✕', false, function () { close(); });
      x.setAttribute('aria-label', 'Close'); x.style.padding = '0 12px';
      row.appendChild(x);
      bar.appendChild(row);
    } else if (mode === 'edit') {
      var ta = el('textarea', 'width:100%;box-sizing:border-box;min-height:90px;max-height:50vh;resize:vertical;font-family:' + MONO + ';font-size:13px;line-height:1.5;border:1px solid ' + C.line2 + ';border-radius:10px;padding:10px;background:' + C.chip + ';outline-color:' + C.blue);
      ta.value = sel.original;
      ta.rows = Math.min(14, sel.original.split('\n').length + 1);
      ta.setAttribute('aria-label', 'Markdown for this part');
      var err = el('span', 'font-size:12px;color:' + C.orange + ';flex:1');
      var save = btn('Save', true, function () {
        save.disabled = true; err.textContent = 'Saving…';
        cur.on.edit({ start: sel.s, end: sel.e, original: sel.original, text: ta.value }).then(function () { close(); }, function (e2) { save.disabled = false; err.textContent = e2.message || 'Could not save.'; });
      });
      bar.appendChild(el('div', 'display:flex;align-items:center;gap:8px', [el('b', 'font-size:13px', 'Edit Markdown'), label]));
      bar.appendChild(ta);
      bar.appendChild(el('div', 'display:flex;align-items:center;gap:8px', [err, btn('Cancel', false, function () { showBar('menu'); }), save]));
      ta.addEventListener('keydown', function (e) { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save.click(); if (e.key === 'Escape') showBar('menu'); });
      setTimeout(function () { ta.focus(); }, 30);
    } else if (mode === 'ask') {
      var inp = el('textarea', 'width:100%;box-sizing:border-box;min-height:56px;resize:vertical;font-size:14px;line-height:1.45;border:1px solid ' + C.line2 + ';border-radius:10px;padding:10px;background:' + C.chip + ';outline-color:' + C.blue);
      inp.placeholder = 'What should change in this part?';
      inp.setAttribute('aria-label', 'What should change in this part');
      var msg = el('span', 'font-size:12px;color:' + C.orange + ';flex:1');
      var go = btn('Send to Lab', true, function () {
        var t = inp.value.trim();
        if (!t) { inp.focus(); return; }
        go.disabled = true; msg.textContent = 'Sending…';
        cur.on.ask({ start: sel.s, end: sel.e, original: sel.original, selection: sel.text, instruction: t }).then(function () { close(); }, function (e2) { go.disabled = false; msg.textContent = e2.message || 'Could not send.'; });
      });
      var chips = el('div', 'display:flex;gap:6px;flex-wrap:wrap', ['Make it shorter', 'Explain in more detail', 'Turn into a table', 'Check this against the code'].map(function (c) {
        var b = el('button', 'height:30px;padding:0 10px;border-radius:15px;border:1px solid ' + C.line2 + ';background:' + C.chip + ';font-size:12px', c);
        b.type = 'button'; b.onclick = function (e) { e.stopPropagation(); inp.value = c; inp.focus(); };
        return b;
      }));
      bar.appendChild(el('div', 'display:flex;align-items:center;gap:8px', [el('b', 'font-size:13px', 'Ask Lab to change this'), label]));
      bar.appendChild(inp);
      bar.appendChild(chips);
      bar.appendChild(el('div', 'display:flex;align-items:center;gap:8px', [msg, btn('Cancel', false, function () { showBar('menu'); }), go]));
      inp.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); go.click(); } if (e.key === 'Escape') showBar('menu'); });
      setTimeout(function () { inp.focus(); }, 30);
    }
    cur.root.appendChild(bar);
    cur.bar = bar;
    place();
    setTimeout(place, 50);
  }

  // A mention: a short readable label plus the exact lines it points at.
  function refOf(sel) {
    var first = (sel.original.split('\n').filter(function (l) { return /\S/.test(l) && !/^\s*\|?[\s:|-]+\|?\s*$/.test(l); })[0] || '')
      .replace(/^[\s>#*+\-|`\d.)]+/, '').replace(/[*_`[\]|]/g, '').replace(/\s+/g, ' ').trim();
    if (sel.text) first = sel.text.replace(/[[\]]/g, '').replace(/\s+/g, ' ').trim();
    if (first.length > 28) first = first.slice(0, 27).replace(/\s+\S*$/, '') + '…';
    var lines = 'L' + (sel.s + 1) + (sel.e - sel.s > 1 ? '–' + sel.e : '');
    return { label: (first || 'part') + ' · ' + lines, start: sel.s, end: sel.e, original: sel.original };
  }
  var picking = null, pickBar = null;
  // The part nearest to a point: the smallest part under it, otherwise the closest part above or below.
  function nearest(x, y) {
    if (!cur) return null;
    var best = null, bestD = Infinity, bestA = Infinity;
    Array.prototype.forEach.call(cur.art.querySelectorAll('[data-s]'), function (n) {
      if (n.querySelector('[data-s]') && n.tagName !== 'TR') return; // leaves only: the most precise parts
      var r = n.getBoundingClientRect();
      if (!r.height) return;
      var dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
      var dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
      var d = dy * 4 + dx, a = r.width * r.height;
      if (d < bestD || (d === bestD && a < bestA)) { best = n; bestD = d; bestA = a; }
    });
    return best;
  }
  var near = null;
  function target(e) {
    var t = e.target.closest ? e.target.closest('main') : null;
    if (!t || !cur) return null;
    return (cur.art.contains(e.target) && blockOf(e.target)) || nearest(e.clientX, e.clientY);
  }
  function hilite(n) {
    if (near === n) return;
    if (near) near.classList.remove('lab-near');
    near = n;
    if (near) near.classList.add('lab-near');
  }
  document.addEventListener('mousemove', function (e) { if (picking) hilite(target(e)); }, true);
  document.addEventListener('click', function (e) {
    if (!picking || (pickBar && pickBar.contains(e.target))) return;
    var t = target(e);
    if (!t) return;
    e.preventDefault(); e.stopPropagation();
    var r = range(t), ls = cur.model.md.split('\n'), en = r[1];
    while (en > r[0] + 1 && /^\s*$/.test(ls[en - 1])) en--;
    var done = picking; stopPick();
    done(refOf({ s: r[0], e: en, original: ls.slice(r[0], en).join('\n'), text: '' }), { x: e.clientX, y: e.clientY });
  }, true);
  function stopPick() {
    hilite(null);
    picking = null;
    document.documentElement.classList.remove('lab-picking');
    if (pickBar && pickBar.parentNode) pickBar.parentNode.removeChild(pickBar);
    pickBar = null;
  }
  // Pick mode: the next tap on a part of the page becomes a mention. Returns false when no page is shown.
  function startPick(done, cancelled) {
    if (!cur || !document.body.contains(cur.art)) return false;
    close(); stopPick();
    picking = done;
    document.documentElement.classList.add('lab-picking');
    pickBar = el('div', 'font-family:Inter, system-ui, sans-serif;position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:60;background:' + C.ink + ';color:#fff;border-radius:22px;padding:8px 8px 8px 16px;display:flex;align-items:center;gap:12px;font-size:14px;box-shadow:0 10px 30px rgba(21,22,26,.3);max-width:calc(100vw - 24px)',
      [el('span', '', '💬 Click where you want to comment')]);
    var c = el('button', 'font-family:Inter, system-ui, sans-serif;height:32px;padding:0 12px;border-radius:16px;border:none;background:#fff;color:' + C.ink + ';font-size:13px;font-weight:600', 'Cancel');
    c.type = 'button';
    c.onclick = function () { stopPick(); if (cancelled) cancelled(); };
    pickBar.appendChild(c);
    document.body.appendChild(pickBar);
    return true;
  }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && picking) { var c = pickBar && pickBar.querySelector('button'); if (c) c.click(); } });

  // ---------- comments: a box at the clicked spot, and pins on parts that have comments ----------
  var pop = null;
  function closePop() { if (pop && pop.parentNode) pop.parentNode.removeChild(pop); pop = null; }
  function sendPref(v) {
    try { if (v != null) localStorage.setItem('lab-send-comments', v ? '1' : '0'); return localStorage.getItem('lab-send-comments') !== '0'; } catch (e) { return v == null ? true : v; }
  }
  function popAt(pt, kids) {
    closePop();
    var rr = cur.root.getBoundingClientRect(), w = Math.min(340, rr.width);
    var left = Math.max(0, Math.min(rr.width - w, pt.x - rr.left - 16)), top = pt.y - rr.top + 14;
    pop = el('div', 'position:absolute;z-index:40;width:' + w + 'px;left:' + left + 'px;top:' + top + 'px;background:#fff;border:1.5px solid ' + C.blue + ';border-radius:14px;box-shadow:0 14px 40px rgba(21,22,26,.22);padding:10px 12px;display:flex;flex-direction:column;gap:8px;font-size:14px;color:' + C.ink, kids);
    pop.addEventListener('click', function (e) { e.stopPropagation(); });
    cur.root.appendChild(pop);
    return pop;
  }
  function compose(ref, pt) {
    if (!cur) return;
    var ta = el('textarea', 'border:none;outline:none;resize:none;min-height:44px;font:inherit;font-size:14px;line-height:1.45;padding:2px 0;background:transparent;color:' + C.ink);
    ta.placeholder = 'Add a comment'; ta.setAttribute('aria-label', 'Comment');
    var box = el('input'); box.type = 'checkbox'; box.checked = sendPref(); box.setAttribute('aria-label', 'Send to Lab'); box.style.cssText = 'width:16px;height:16px;margin:0;accent-color:' + C.blue;
    var msg = el('span', 'font-size:12px;color:' + C.orange);
    var go = el('button', 'width:32px;height:32px;border-radius:16px;border:none;background:' + C.blue + ';color:#fff;font-size:16px;display:flex;align-items:center;justify-content:center', '↑');
    go.type = 'button'; go.setAttribute('aria-label', 'Post comment');
    function post() {
      var t = ta.value.trim();
      if (!t) { ta.focus(); return; }
      go.disabled = true; sendPref(box.checked);
      cur.on.comment({ label: ref.label, start: ref.start, end: ref.end, original: ref.original, text: t, send: box.checked })
        .then(function () { closePop(); }, function (e) { go.disabled = false; msg.textContent = e.message || 'Could not save.'; });
    }
    go.onclick = post;
    ta.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); post(); }
      if (e.key === 'Escape') closePop();
    });
    popAt(pt, [
      el('div', 'display:flex;align-items:center;gap:8px', [el('span', 'flex:1;min-width:0;font-size:12px;color:' + C.soft + ';overflow:hidden;text-overflow:ellipsis;white-space:nowrap', ref.label),
        closeBtn()]),
      ta,
      el('div', 'display:flex;align-items:center;gap:8px', [el('label', 'display:flex;align-items:center;gap:8px;font-size:13px;color:' + C.mid + ';cursor:pointer;flex:1', [box, 'Send to Lab']), msg, go])]);
    setTimeout(function () { ta.focus(); }, 30);
  }
  function closeBtn() {
    var x = el('button', 'width:26px;height:26px;border-radius:13px;border:none;background:transparent;color:' + C.soft + ';font-size:16px', '×');
    x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.onclick = closePop;
    return x;
  }
  function ago(iso) {
    var m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    return !(m >= 1) ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' d ago';
  }
  function showComment(c, pin) {
    var r = pin.getBoundingClientRect();
    var acts = el('div', 'display:flex;align-items:center;gap:8px;flex-wrap:wrap');
    if (c.sent) acts.appendChild(el('span', 'font-size:12px;color:' + C.green + ';flex:1', '✓ Sent to Lab ' + ago(c.sent)));
    else {
      acts.appendChild(el('span', 'flex:1'));
      acts.appendChild(btn('✦ Send to Lab', true, function () { cur.on.commentAction(c.id, { send: true }).then(closePop); }));
    }
    acts.appendChild(btn('Resolve', false, function () { cur.on.commentAction(c.id, { resolve: true }).then(closePop); }));
    popAt({ x: r.left, y: r.bottom - 4 }, [
      el('div', 'display:flex;align-items:center;gap:8px', [el('span', 'flex:1;min-width:0;font-size:12px;color:' + C.soft + ';overflow:hidden;text-overflow:ellipsis;white-space:nowrap', c.label + ' · ' + ago(c.at)), closeBtn()]),
      el('div', 'white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.5', c.text),
      acts]);
  }
  function pins(comments) {
    if (!comments || !comments.length) return;
    var md = cur.model.md, lines = md.split('\n'), rr = cur.root.getBoundingClientRect();
    var stack = {};
    comments.forEach(function (c) {
      var start = c.start;
      if (lines.slice(c.start, c.end).join('\n') !== c.original) { // the part moved: find its text again
        var at = c.original ? md.indexOf(c.original) : -1;
        if (at >= 0) start = md.slice(0, at).split('\n').length - 1; // otherwise Lab changed that part: keep the pin on the same line

      }
      var all = Array.prototype.filter.call(cur.art.querySelectorAll('[data-s]'), function (n) { return n.getBoundingClientRect().height; });
      var target = all.filter(function (n) { return Number(n.getAttribute('data-s')) === start; }).pop()
        || all.filter(function (n) { return Number(n.getAttribute('data-s')) <= start; }).pop(); // nearest part at or above that line
      if (!target) return;
      var tr = target.getBoundingClientRect(), n = stack[start] = (stack[start] || 0) + 1;
      var pin = el('button', 'position:absolute;z-index:8;width:26px;height:26px;border-radius:13px 13px 13px 3px;border:2px solid #fff;box-shadow:0 2px 8px rgba(21,22,26,.25);background:' + (c.sent ? C.green : C.blue) + ';color:#fff;font-size:12px;display:flex;align-items:center;justify-content:center;padding:0', '💬');
      pin.type = 'button'; pin.title = c.text; pin.setAttribute('aria-label', 'Comment: ' + c.text);
      pin.style.left = Math.round(Math.min(rr.width - 30, tr.right - rr.left + 6 - (n - 1) * 0)) + 'px';
      pin.style.top = Math.round(tr.top - rr.top - 4 + (n - 1) * 30) + 'px';
      pin.onclick = function (e) { e.stopPropagation(); showComment(c, pin); };
      cur.root.appendChild(pin);
    });
  }

  // model: { md, v, count, when, source, note, editing: {start, end} | null }
  function render(root, model, on) {
    css();
    if (cur && cur.root !== root) cur = null;
    var keep = cur && cur.sel && cur.model && cur.model.md === model.md ? cur.sel : null;
    root.textContent = '';
    root.style.cssText = 'position:relative;display:flex;flex-direction:column;gap:12px;min-width:0';
    model.editable = model.v === model.count;
    var latest = model.editable;
    function nav(label, aria, enabled, fn) {
      var b = el('button', 'width:36px;height:36px;border-radius:18px;border:1px solid ' + C.line + ';background:#fff;font-size:16px;flex-shrink:0;opacity:' + (enabled ? 1 : .35), label);
      b.setAttribute('aria-label', aria); b.disabled = !enabled; b.onclick = fn;
      return b;
    }
    var who = { you: 'edited by you', ask: 'edited by Lab', lab: 'written by Lab', converted: 'converted from the old dashboard' }[model.source] || '';
    root.appendChild(el('div', 'display:flex;align-items:center;gap:8px', [
      el('span', 'flex:1;min-width:0;font-family:' + MONO + ';font-size:11px;line-height:1.5;color:' + (latest ? C.soft : C.orange),
        'Saved ' + model.when + ' · version ' + model.v + ' of ' + model.count + (who ? ' · ' + who : '') + (latest ? '' : ' (older)')),
      model.count > 1 ? nav('‹', 'Older version', model.v > 1, function () { on.version(model.v - 1); }) : null,
      model.count > 1 ? nav('›', 'Newer version', !latest, function () { on.version(model.v + 1); }) : null]));

    var art = el('article', 'background:#fff;border:1px solid ' + C.line + ';border-radius:18px;padding:18px 18px 22px;display:flex;flex-direction:column;gap:12px;font-size:15px;line-height:1.6;color:' + C.ink + ';min-width:0');
    art.className = 'lab-md';
    var lines = String(model.md || '').replace(/\r\n?/g, '\n').split('\n');
    var tree = parseLines(lines, 0);
    var ctx = { firstLine: tree.length && tree[0].type === 'h' && tree[0].level === 1 ? tree[0].s : -1 };
    tree.forEach(function (n) {
      try { art.appendChild(block(n, 0, ctx)); }
      catch (e) { art.appendChild(mark(el('pre', 'margin:0;white-space:pre-wrap;font-family:' + MONO + ';font-size:12px', lines.slice(n.s, n.e).join('\n')), n)); }
    });
    root.appendChild(art);
    root.appendChild(el('span', 'font-size:12px;color:' + C.soft + ';text-align:center', latest ? 'Tap or select any part to edit it or ask Lab to change it.' : ''));

    closePop();
    cur = { root: root, art: art, model: model, on: on, sel: null, mode: null, bar: null };
    setTimeout(function () { if (cur && cur.art === art) pins(model.comments); }, 0);
    if (model.editing) {
      Array.prototype.forEach.call(art.querySelectorAll('[data-s]'), function (x) {
        var r = range(x);
        if (r[0] >= model.editing.start && r[1] <= model.editing.end) x.classList.add('lab-wait');
      });
    }
    art.addEventListener('click', function (e) {
      if (picking) return;
      if (e.target.closest && e.target.closest('a,button,input,textarea,select,option,summary,details')) return;
      var s = window.getSelection();
      if (s && !s.isCollapsed && art.contains(s.anchorNode)) { fromSelection(); return; }
      var b = blockOf(e.target);
      if (!b) { close(); return; }
      if (cur.sel && cur.anchor === b && !cur.mode) { close(); return; }
      pick(b, b, '');
    });
    if (keep) {
      var again = Array.prototype.filter.call(art.querySelectorAll('[data-s]'), function (x) { var r = range(x); return r[0] === keep.s; })[0];
      if (again) { var last = within(keep.s, keep.e).pop() || again; pick(again, last, keep.text); }
    }
  }
  window.addEventListener('resize', function () { place(); if (cur) { Array.prototype.forEach.call(cur.root.querySelectorAll(':scope > button[aria-label^="Comment:"]'), function (b) { b.remove(); }); pins(cur.model.comments); } });
  window.LabMd = { render: render, pick: startPick, compose: compose, stopPick: stopPick, busy: busy, parse: function (md) { return parseLines(String(md).split('\n'), 0); } };
})();
