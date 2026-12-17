// Lab dashboard renderer: draws a page from the saved page data (see PAGE_FORMAT in server.mjs).
// Everything is built with DOM nodes and textContent, so page data can never inject markup.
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
  function str(v) { return v == null ? '' : String(v).replace(/\*\*/g, '').replace(/`/g, ''); }
  function arr(v) { return Array.isArray(v) ? v : []; }
  function card(title, body, extra) {
    var head = title ? el('div', 'display:flex;align-items:center;justify-content:space-between;gap:8px', [
      el('h3', 'margin:0;font-family:' + MONO + ';font-size:11px;letter-spacing:.06em;color:' + C.soft + ';font-weight:500;text-transform:uppercase', str(title)), extra]) : null;
    return el('section', 'background:#fff;border:1px solid ' + C.line + ';border-radius:16px;padding:14px;display:flex;flex-direction:column;gap:12px;min-width:0', [head, body]);
  }
  function tags(list) {
    list = arr(list).filter(Boolean);
    if (!list.length) return null;
    return el('div', 'display:flex;flex-wrap:wrap;gap:6px', list.map(function (t) {
      return el('span', 'font-family:' + MONO + ';font-size:11px;color:' + C.mid + ';background:' + C.chip + ';border:1px solid ' + C.line + ';border-radius:8px;padding:2px 7px;overflow-wrap:anywhere', str(t));
    }));
  }
  function chevron() {
    var s = el('span', 'flex-shrink:0;width:20px;height:20px;display:flex;align-items:center;justify-content:center;color:' + C.soft + ';transition:transform .15s', '›');
    s.className = 'lab-chev';
    return s;
  }
  // A row that opens on tap. Falls back to a plain row when there is nothing to open.
  function fold(summaryKids, bodyKids, open) {
    bodyKids = bodyKids.filter(Boolean);
    if (!bodyKids.length) return el('div', 'display:flex;align-items:flex-start;gap:10px;min-height:32px', summaryKids);
    var d = el('details', 'min-width:0');
    var s = el('summary', 'list-style:none;display:flex;align-items:flex-start;gap:10px;cursor:pointer;min-height:32px;-webkit-tap-highlight-color:transparent', summaryKids.concat([chevron()]));
    d.appendChild(s);
    d.appendChild(el('div', 'padding:6px 0 4px;display:flex;flex-direction:column;gap:8px', bodyKids));
    if (open) d.open = true;
    return d;
  }
  function para(t) { return t ? el('p', 'margin:0;font-size:14px;line-height:1.5;color:' + C.mid + ';overflow-wrap:anywhere;white-space:pre-wrap', str(t)) : null; }

  var draw = {
    stats: function (b) {
      var items = arr(b.items);
      var cols = items.length === 2 || items.length === 4 ? 2 : Math.min(3, items.length || 1);
      var g = el('div', 'display:grid;grid-template-columns:repeat(' + cols + ',minmax(0,1fr));gap:8px', items.map(function (i) {
        return el('div', 'background:#fff;border:1px solid ' + C.line + ';border-radius:14px;padding:12px;min-width:0', [
          el('div', 'font-family:' + HEAD + ';font-size:22px;font-weight:600;overflow-wrap:anywhere;line-height:1.15', str(i.value)),
          el('div', 'font-size:12px;color:' + C.soft + ';margin-top:2px', str(i.label)),
          i.note ? el('div', 'font-size:11px;color:' + C.soft + ';margin-top:4px;line-height:1.35', str(i.note)) : null]);
      }));
      g.className = 'lab-stats';
      return g;
    },
    flow: function (b) {
      var steps = arr(b.steps), folds = [];
      var body = el('div', 'display:flex;flex-direction:column', steps.map(function (s, i) {
        var last = i === steps.length - 1;
        var f = fold([el('span', 'flex:1;font-size:14px;font-weight:600;line-height:1.4;padding-top:3px;overflow-wrap:anywhere', str(s.title))], [para(s.detail), tags(s.tags)], false);
        folds.push(f);
        return el('div', 'display:flex;gap:12px', [
          el('div', 'display:flex;flex-direction:column;align-items:center;flex-shrink:0', [
            el('span', 'width:26px;height:26px;border-radius:13px;background:' + C.ink + ';color:#fff;font-family:' + MONO + ';font-size:12px;display:flex;align-items:center;justify-content:center', i + 1),
            last ? null : el('span', 'flex:1;width:2px;min-height:14px;background:' + C.line2 + ';margin:4px 0')]),
          el('div', 'flex:1;min-width:0;padding-bottom:' + (last ? 0 : 12) + 'px', f)]);
      }));
      var all = el('button', 'border:0;background:transparent;color:' + C.blue + ';font-size:12px;font-weight:600;padding:4px 0;min-height:28px', 'Expand all');
      all.onclick = function () {
        var open = all.textContent === 'Expand all';
        folds.forEach(function (f) { if (f.tagName === 'DETAILS') f.open = open; });
        all.textContent = open ? 'Collapse all' : 'Expand all';
      };
      return card(b.title || 'How it works', body, steps.some(function (s) { return s.detail; }) ? all : null);
    },
    cards: function (b) {
      return card(b.title, el('div', 'display:flex;flex-direction:column;gap:8px', arr(b.items).map(function (i) {
        return el('div', 'border:1px solid ' + C.line + ';border-radius:12px;padding:8px 12px;background:' + C.chip,
          fold([el('span', 'flex:1;font-size:14px;font-weight:600;line-height:1.4;padding-top:5px;overflow-wrap:anywhere', str(i.title))], [para(i.text), tags(i.tags)], false));
      })));
    },
    table: function (b) {
      var cols = arr(b.columns), rows = arr(b.rows);
      var tb = el('tbody');
      var count = el('span', 'font-size:12px;color:' + C.soft, rows.length + ' rows');
      function fill(q) {
        tb.textContent = ''; var n = 0;
        rows.forEach(function (r) {
          r = arr(r);
          if (q && r.join(' ').toLowerCase().indexOf(q) < 0) return;
          n++;
          tb.appendChild(el('tr', '', r.map(function (c, i) {
            return el('td', 'padding:8px 10px 8px 0;border-top:1px solid ' + C.line + ';font-size:13px;line-height:1.4;vertical-align:top;overflow-wrap:anywhere;' + (i === 0 ? 'font-family:' + MONO + ';font-size:12px;white-space:nowrap' : 'min-width:110px'), str(c));
          })));
        });
        count.textContent = n + (n === 1 ? ' row' : ' rows');
      }
      fill('');
      var table = el('table', 'border-collapse:collapse;width:100%', [
        el('thead', '', el('tr', '', cols.map(function (c) { return el('th', 'text-align:left;padding:0 10px 6px 0;font-size:11px;font-weight:600;color:' + C.soft + ';white-space:nowrap', str(c)); }))), tb]);
      var filter = null;
      if (rows.length > 6) {
        filter = el('input', 'height:40px;border-radius:20px;border:1px solid ' + C.line2 + ';background:' + C.chip + ';padding:0 14px;font-size:14px;width:100%;box-sizing:border-box;outline-color:' + C.blue);
        filter.placeholder = 'Filter…'; filter.setAttribute('aria-label', 'Filter rows');
        filter.oninput = function () { fill(filter.value.trim().toLowerCase()); };
      }
      return card(b.title, el('div', 'display:flex;flex-direction:column;gap:10px;min-width:0', [filter, el('div', 'overflow-x:auto', table)]), count);
    },
    bars: function (b) {
      var items = arr(b.items);
      var top = items.reduce(function (m, i) { return Math.max(m, Number(i.max) || 0, Number(i.value) || 0); }, 0) || 1;
      return card(b.title, el('div', 'display:flex;flex-direction:column;gap:12px', items.map(function (i) {
        var max = Number(i.max) || top, pct = Math.max(0, Math.min(100, ((Number(i.value) || 0) / max) * 100));
        return el('div', 'display:flex;flex-direction:column;gap:6px', [
          el('div', 'display:flex;justify-content:space-between;gap:10px;font-size:14px', [el('span', 'overflow-wrap:anywhere', str(i.label)), el('span', 'font-family:' + MONO + ';font-size:13px;white-space:nowrap', str(i.value) + str(i.unit))]),
          el('div', 'height:8px;border-radius:4px;background:#ECEAE3', el('div', 'height:8px;border-radius:4px;background:' + C.blue + ';width:' + pct + '%'))]);
      })));
    },
    files: function (b) {
      return card(b.title || 'Where the code lives', el('div', 'display:flex;flex-direction:column;gap:10px', arr(b.items).map(function (i) {
        return el('div', 'display:flex;flex-direction:column;gap:2px', [
          el('span', 'font-family:' + MONO + ';font-size:12px;color:' + C.blue + ';overflow-wrap:anywhere', str(i.path)),
          i.note ? el('span', 'font-size:13px;color:' + C.mid + ';line-height:1.4', str(i.note)) : null]);
      })));
    },
    kv: function (b) {
      return card(b.title, el('div', 'display:flex;flex-direction:column', arr(b.items).map(function (i, n) {
        return el('div', 'display:flex;justify-content:space-between;gap:14px;padding:8px 0;font-size:14px;' + (n ? 'border-top:1px solid ' + C.line : ''), [
          el('span', 'color:' + C.soft + ';flex-shrink:0;max-width:45%', str(i.k)), el('span', 'text-align:right;overflow-wrap:anywhere', str(i.v))]);
      })));
    },
    list: function (b) {
      return card(b.title, el('ul', 'margin:0;padding-left:18px;display:flex;flex-direction:column;gap:6px;font-size:14px;line-height:1.5;color:' + C.mid, arr(b.items).map(function (i) {
        return el('li', 'overflow-wrap:anywhere', str(typeof i === 'object' && i ? (i.text || i.title || '') : i));
      })));
    },
    note: function (b) {
      var t = { warn: [C.orangeBg, C.orangeLine], good: [C.greenBg, C.greenLine] }[b.tone] || [C.blueBg, C.blueLine];
      return el('div', 'background:' + t[0] + ';border:1px solid ' + t[1] + ';border-radius:14px;padding:12px 14px;font-size:14px;line-height:1.5;overflow-wrap:anywhere', str(b.text));
    },
    diagram: function (b) {
      var nodes = arr(b.nodes).filter(function (n) { return n && n.id != null; }), edges = arr(b.edges).filter(function (e) { return e; });
      var byId = {}, level = {};
      nodes.forEach(function (n) { byId[n.id] = n; level[n.id] = 0; });
      edges = edges.filter(function (e) { return byId[e.from] && byId[e.to] && e.from !== e.to; });
      for (var pass = 0; pass < nodes.length; pass++) { // longest-path layering; the pass cap keeps cycles finite
        var moved = false;
        edges.forEach(function (e) { if (level[e.to] < level[e.from] + 1 && level[e.from] + 1 < nodes.length) { level[e.to] = level[e.from] + 1; moved = true; } });
        if (!moved) break;
      }
      var rows = [];
      nodes.forEach(function (n) { (rows[level[n.id]] = rows[level[n.id]] || []).push(n); });
      rows = rows.filter(Boolean);
      var boxes = {}, picked = null;
      var info = el('div', 'font-size:13px;line-height:1.5;color:' + C.mid + ';background:' + C.chip + ';border:1px solid ' + C.line + ';border-radius:12px;padding:10px 12px', 'Tap a part to see what it connects to.');
      function paint() {
        var near = {};
        edges.forEach(function (e) { if (e.from === picked) near[e.to] = 1; if (e.to === picked) near[e.from] = 1; });
        nodes.forEach(function (n) {
          var on = n.id === picked, nb = near[n.id];
          boxes[n.id].style.background = on ? C.ink : nb ? C.blueBg : '#fff';
          boxes[n.id].style.color = on ? '#fff' : C.ink;
          boxes[n.id].style.borderColor = on ? C.ink : nb ? C.blue : C.line2;
          boxes[n.id].style.opacity = picked && !on && !nb ? '.45' : '1';
          boxes[n.id].setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        info.textContent = '';
        if (!picked) { info.textContent = 'Tap a part to see what it connects to.'; return; }
        var n = byId[picked];
        info.appendChild(el('div', 'font-weight:600;color:' + C.ink, str(n.label || n.id)));
        if (n.note) info.appendChild(el('div', 'margin-bottom:4px', str(n.note)));
        var lines = 0;
        edges.forEach(function (e) {
          if (e.from !== picked && e.to !== picked) return;
          lines++;
          var out = e.from === picked, other = byId[out ? e.to : e.from];
          info.appendChild(el('div', 'display:flex;gap:6px', [el('span', 'font-family:' + MONO + ';color:' + C.blue + ';flex-shrink:0', out ? '→' : '←'),
            el('span', 'overflow-wrap:anywhere', str(other.label || other.id) + (e.label ? ' · ' + str(e.label) : ''))]));
        });
        if (!lines) info.appendChild(el('div', '', 'No connections listed.'));
      }
      var body = el('div', 'display:flex;flex-direction:column;align-items:center;gap:4px', []);
      rows.forEach(function (row, i) {
        if (i) body.appendChild(el('span', 'color:#8A8C93;font-size:16px;line-height:1', '↓'));
        body.appendChild(el('div', 'display:flex;flex-wrap:wrap;justify-content:center;gap:8px;width:100%', row.map(function (n) {
          var bx = el('button', 'flex:1 1 96px;max-width:100%;min-height:52px;border:1px solid ' + C.line2 + ';border-radius:10px;padding:6px 8px;font-size:13px;line-height:1.3;text-align:center;overflow-wrap:anywhere;transition:opacity .15s', [
            el('b', 'display:block', str(n.label || n.id)), n.note ? el('span', 'display:block;font-size:11px;opacity:.75;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden', str(n.note)) : null]);
          bx.onclick = function () { picked = picked === n.id ? null : n.id; paint(); };
          boxes[n.id] = bx;
          return bx;
        })));
      });
      paint();
      return card(b.title || 'How the parts connect', el('div', 'display:flex;flex-direction:column;gap:12px', [body, info]));
    }
  };

  // Plain replies saved before a page had dashboard data: tidy them instead of showing raw markdown.
  function fromText(text) {
    var blocks = [], cur = null;
    String(text || '').split('\n').forEach(function (line) {
      var t = line.trim();
      if (!t) return;
      var head = /^(#{1,4}\s+(.+)|\*\*(.+?)\*\*:?\s*(\(.*\))?)$/.exec(t);
      if (head) { cur = { type: 'list', title: str(head[2] || (head[3] + (head[4] ? ' ' + head[4] : ''))), items: [] }; blocks.push(cur); return; }
      if (!cur) { cur = { type: 'list', title: '', items: [] }; blocks.push(cur); }
      cur.items.push(str(t.replace(/^([-*•]|\d+[.)])\s+/, '')));
    });
    return { blocks: blocks.filter(function (b) { return b.items.length; }) };
  }

  function render(root, model, on) {
    root.textContent = '';
    root.style.cssText = 'display:flex;flex-direction:column;gap:12px;min-width:0';
    if (!document.getElementById('lab-dash-css')) {
      var st = el('style', '', 'details[open]>summary .lab-chev{transform:rotate(90deg)}summary::-webkit-details-marker{display:none}');
      st.id = 'lab-dash-css'; document.head.appendChild(st);
    }
    var doc = model.doc || fromText(model.text);
    if (model.doc) {
      function nav(label, aria, enabled, fn) {
        var b = el('button', 'width:36px;height:36px;border-radius:18px;border:1px solid ' + C.line + ';background:#fff;font-size:16px;flex-shrink:0;opacity:' + (enabled ? 1 : .35), label);
        b.setAttribute('aria-label', aria); b.disabled = !enabled; b.onclick = fn;
        return b;
      }
      var latest = model.v === model.count;
      root.appendChild(el('div', 'display:flex;align-items:center;gap:8px', [
        el('div', 'flex:1;min-width:0;display:flex;flex-direction:column;gap:2px', [
          doc.summary ? el('span', 'font-size:14px;line-height:1.45;color:' + C.mid, str(doc.summary)) : null,
          el('span', 'font-family:' + MONO + ';font-size:11px;color:' + (latest ? C.soft : C.orange), 'Saved ' + model.when + ' · version ' + model.v + ' of ' + model.count + (latest ? '' : ' (older)'))]),
        model.count > 1 ? nav('‹', 'Older version', model.v > 1, function () { on.version(model.v - 1); }) : null,
        model.count > 1 ? nav('›', 'Newer version', !latest, function () { on.version(model.v + 1); }) : null]));
    }
    arr(doc.blocks).forEach(function (b) {
      if (!b || typeof b !== 'object') return;
      try { root.appendChild((draw[b.type] || draw.list)(b)); } catch (e) { root.appendChild(draw.note({ tone: 'warn', text: 'One section could not be drawn (' + str(b.type) + ').' })); }
    });
    if (!model.doc) root.appendChild(draw.note({ text: 'This page was saved as plain text. Ask Lab to “Update this page” to turn it into a dashboard.' }));
  }
  window.LabDash = { render: render, diagram: draw.diagram };
})();
