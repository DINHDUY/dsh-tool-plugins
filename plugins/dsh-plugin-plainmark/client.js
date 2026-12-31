window.__ModuleLoader__.load({
  id: 'dsh-plugin-plainmark',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const NS = 'plainmark';
    const PANEL_ID = 'plainmark-editor';
    const STORAGE_PREFIX = 'plainmark.doc.';
    const LAST_KEY = 'plainmark.last';

    /* ============================== regexes ============================== */

    const ITEM_RE = /^( {0,20})([-*+]|\d{1,9}[.)])(\s+)(.*)$/;
    const HEADING_RE = /^ {0,3}(#{1,6})(?:\s+|$)/;
    const FENCE_RE = /^( {0,3})(`{3,}|~{3,})\s*([^`\n]*)$/;
    const HR_RE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
    const QUOTE_RE = /^ {0,3}>/;
    const FN_DEF_RE = /^ {0,3}\[\^[^\]\s]+\]:/;
    const TABLE_DELIM_RE = /^ {0,3}\|?\s*:?-{1,}:?\s*(?:\|\s*:?-{1,}:?\s*)*\|?\s*$/;
    const ESCAPEABLE = '\\`*_{}[]()#+-.!>"\'|~$';

    function escapeRegexChar(s) {
      return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    /* ============================ inline parser =========================== */

    function parseInlines(text) {
      const nodes = [];
      let buf = '';
      const flush = () => {
        if (buf) {
          nodes.push(document.createTextNode(buf));
          buf = '';
        }
      };
      let i = 0;
      const n = text.length;
      while (i < n) {
        const ch = text[i];
        const rest = text.slice(i);
        let m;
        // backslash escape
        if (ch === '\\' && i + 1 < n && ESCAPEABLE.includes(text[i + 1])) {
          buf += text[i + 1];
          i += 2;
          continue;
        }
        // code span
        if (ch === '`' && (m = /^(`+)([\s\S]*?)\1(?!`)/.exec(rest))) {
          flush();
          const code = document.createElement('code');
          code.className = 'plainmark-code';
          let inner = m[2];
          if (inner.length >= 2 && inner.startsWith(' ') && inner.endsWith(' ') && inner.trim()) {
            inner = inner.slice(1, -1);
          }
          code.textContent = inner;
          nodes.push(code);
          i += m[0].length;
          continue;
        }
        // image
        if (ch === '!' && (m = /^!\[([^\]]*)\]\(\s*([^\s)]+)(?:\s+"([^"]*)")?\s*\)/.exec(rest))) {
          flush();
          const img = document.createElement('img');
          img.className = 'plainmark-image';
          img.src = m[2];
          img.alt = m[1] || '';
          if (m[3]) img.title = m[3];
          img.loading = 'lazy';
          nodes.push(img);
          i += m[0].length;
          continue;
        }
        // link
        if (ch === '[' && (m = /^\[([^\]]*)\]\(\s*([^\s)]+)(?:\s+"([^"]*)")?\s*\)/.exec(rest))) {
          flush();
          const a = document.createElement('a');
          a.className = 'plainmark-link';
          a.href = m[2];
          a.textContent = m[1] || m[2];
          if (m[3]) a.title = m[3];
          if (/^(https?|mailto):/i.test(m[2])) {
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
          }
          nodes.push(a);
          i += m[0].length;
          continue;
        }
        // wikilink [[Target|Alias]]
        if (ch === '[' && (m = /^\[\[([^\]|]+?)(?:\|([^\]]+?))?\]\]/.exec(rest))) {
          flush();
          const s = document.createElement('span');
          s.className = 'plainmark-wikilink';
          s.textContent = m[2] || m[1];
          s.title = '[[' + m[1] + ']]';
          nodes.push(s);
          i += m[0].length;
          continue;
        }
        // footnote reference
        if (ch === '[' && (m = /^\[\^([^\]\s]+)\]/.exec(rest))) {
          flush();
          const s = document.createElement('sup');
          s.className = 'plainmark-fnref';
          s.textContent = m[1];
          nodes.push(s);
          i += m[0].length;
          continue;
        }
        // autolink <url>
        if (ch === '<' && (m = /^<((?:https?|ftp|mailto):[^\s>]+)>/.exec(rest))) {
          flush();
          const a = document.createElement('a');
          a.className = 'plainmark-link';
          a.href = m[1];
          a.textContent = m[1];
          if (/^https?:/i.test(m[1])) {
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
          }
          nodes.push(a);
          i += m[0].length;
          continue;
        }
        // inline math $...$
        if (ch === '$' && i + 1 < n && text[i + 1] !== ' ' && text[i + 1] !== '$') {
          let j = i + 1;
          let found = -1;
          while (j < n) {
            if (text[j] === '$' && text[j - 1] !== '\\' && !/\s/.test(text[j - 1])) {
              found = j;
              break;
            }
            j++;
          }
          if (found > 0) {
            flush();
            const tex = text.slice(i + 1, found);
            const s = document.createElement('span');
            if (katexLib && !(currentRenderEditor && currentRenderEditor.exporting)) {
              s.className = 'plainmark-math plainmark-math-rendered';
              try {
                s.innerHTML = katexLib.renderToString(tex, { displayMode: false, throwOnError: false, output: 'html' });
              } catch (e) {
                s.className = 'plainmark-math';
                s.textContent = tex;
              }
            } else {
              s.className = 'plainmark-math';
              s.textContent = tex;
              if (!katexLib) ensureKatex(currentRenderEditor);
            }
            nodes.push(s);
            i = found + 1;
            continue;
          }
        }
        // bare URL autolink (GFM)
        if ((ch === 'h' || ch === 'w') && (i === 0 || !/\w/.test(text[i - 1])) &&
            (m = /^(https?:\/\/[^\s<]+|www\.[^\s<]+)(?=[\s<]|$)/.exec(rest))) {
          let url = m[1];
          const tm = /[.,;:!?)]+$/.exec(url);
          if (tm) url = url.slice(0, url.length - tm[0].length);
          if (url) {
            flush();
            const a = document.createElement('a');
            a.className = 'plainmark-link';
            a.href = /^https?:/i.test(url) ? url : 'https://' + url;
            a.textContent = url;
            a.target = '_blank';
            a.rel = 'noopener noreferrer';
            nodes.push(a);
            i += url.length;
            continue;
          }
        }
        // strong + em + strikethrough
        if ((ch === '*' || ch === '_') && (i === 0 || !/\w/.test(text[i - 1]))) {
          if ((m = /^(\*\*\*|___)(?=\S)([\s\S]*?\S)\1(?!\1)/.exec(rest))) {
            flush();
            const strong = document.createElement('strong');
            const em = document.createElement('em');
            parseInlines(m[2]).forEach((nd) => em.appendChild(nd));
            strong.appendChild(em);
            nodes.push(strong);
            i += m[0].length;
            continue;
          }
          if ((m = /^(\*\*|__)(?=\S)([\s\S]*?\S)\1(?!\1)/.exec(rest))) {
            flush();
            const strong = document.createElement('strong');
            parseInlines(m[2]).forEach((nd) => strong.appendChild(nd));
            nodes.push(strong);
            i += m[0].length;
            continue;
          }
          if ((m = /^(\*|_)(?=\S)([^*_]*?\S)\1(?!\1)/.exec(rest))) {
            flush();
            const em = document.createElement('em');
            parseInlines(m[2]).forEach((nd) => em.appendChild(nd));
            nodes.push(em);
            i += m[0].length;
            continue;
          }
        }
        if (ch === '~' && (m = /^~~(?=\S)([\s\S]*?\S)~~/.exec(rest))) {
          flush();
          const del = document.createElement('del');
          parseInlines(m[1]).forEach((nd) => del.appendChild(nd));
          nodes.push(del);
          i += m[0].length;
          continue;
        }
        buf += ch;
        i++;
      }
      flush();
      return nodes;
    }

    function appendInline(el, text) {
      parseInlines(text).forEach((nd) => el.appendChild(nd));
    }

    /* ============================ block parser ============================ */

    function parseBlocks(source) {
      const lines = source.split('\n');
      const n = lines.length;
      const blocks = [];
      let i = 0;

      const isBlank = (s) => /^\s*$/.test(s);
      const mk = (kind, start, end) => ({
        kind,
        start,
        end,
        text: lines.slice(start, end + 1).join('\n'),
      });
      function startsBlock(s) {
        return HEADING_RE.test(s) || FENCE_RE.test(s) || HR_RE.test(s) ||
          QUOTE_RE.test(s) || ITEM_RE.test(s) || FN_DEF_RE.test(s);
      }

      // front matter
      if (n > 0 && /^---\s*$/.test(lines[0])) {
        for (let j = 1; j < n; j++) {
          if (/^(---|\.\.\.)\s*$/.test(lines[j])) {
            blocks.push(mk('frontmatter', 0, j));
            i = j + 1;
            break;
          }
        }
      }

      while (i < n) {
        if (isBlank(lines[i])) {
          i++;
          continue;
        }
        const line = lines[i];

        // fenced code
        const fm = FENCE_RE.exec(line);
        if (fm) {
          const tick = fm[2][0];
          const len = fm[2].length;
          const closeRe = new RegExp('^ {0,3}' + escapeRegexChar(tick.repeat(len)) + '\\s*$');
          let j = i + 1;
          while (j < n && !closeRe.test(lines[j])) j++;
          const end = j < n ? j : n - 1;
          blocks.push({
            kind: 'code',
            lang: (fm[3] || '').trim(),
            start: i,
            end,
            text: lines.slice(i, end + 1).join('\n'),
          });
          i = end + 1;
          continue;
        }

        // math block $$...$$
        if (/^\s*\$\$/.test(line)) {
          let j = i + 1;
          while (j < n && !/^\s*\$\$\s*$/.test(lines[j]) && !(j > i + 1 && /\$\$\s*$/.test(lines[j]))) j++;
          const end = j < n ? j : n - 1;
          blocks.push(mk('math', i, end));
          i = end + 1;
          continue;
        }

        // heading
        const hd = HEADING_RE.exec(line);
        if (hd) {
          const b = mk('heading', i, i);
          b.level = hd[1].length;
          blocks.push(b);
          i++;
          continue;
        }

        // horizontal rule
        if (HR_RE.test(line)) {
          blocks.push(mk('hr', i, i));
          i++;
          continue;
        }

        // footnote definition
        if (FN_DEF_RE.test(line)) {
          let j = i + 1;
          while (j < n && !isBlank(lines[j]) && !startsBlock(lines[j])) j++;
          blocks.push(mk('footnote-def', i, j - 1));
          i = j;
          continue;
        }

        // blockquote (with optional callout tag)
        if (QUOTE_RE.test(line)) {
          let j = i;
          while (j < n && !isBlank(lines[j]) && (QUOTE_RE.test(lines[j]) || (j > i && !startsBlock(lines[j])))) j++;
          blocks.push(mk('quote', i, j - 1));
          i = j;
          continue;
        }

        // list
        if (ITEM_RE.test(line)) {
          let j = i;
          let prevKind = null; // 'ordered' | bullet character, at sibling level
          let prevIndent = 0;
          while (j < n) {
            const l = lines[j];
            if (isBlank(l)) {
              let k = j;
              while (k < n && isBlank(lines[k])) k++;
              if (k < n && (/^ {2,}/.test(lines[k]) || ITEM_RE.test(lines[k]))) {
                j = k;
                continue;
              }
              break;
            }
            const im = ITEM_RE.exec(l);
            if (im) {
              const indent = im[1].length;
              const kind = /^\d/.test(im[2]) ? 'ordered' : im[2];
              if (indent <= prevIndent) {
                if (prevKind !== null && kind !== prevKind) break;
                prevKind = kind;
              }
              prevIndent = indent;
              j++;
              continue;
            }
            if (/^ {2,}/.test(l)) {
              j++;
              continue;
            }
            break;
          }
          blocks.push(mk('list', i, j - 1));
          i = j;
          continue;
        }

        // table
        if (line.includes('|') && i + 1 < n && lines[i + 1].includes('-') && TABLE_DELIM_RE.test(lines[i + 1])) {
          let j = i + 2;
          while (j < n && !isBlank(lines[j]) && lines[j].includes('|')) j++;
          blocks.push(mk('table', i, j - 1));
          i = j;
          continue;
        }

        // paragraph
        let j = i;
        while (j < n && !isBlank(lines[j]) && !startsBlock(lines[j])) j++;
        blocks.push(mk('paragraph', i, j - 1));
        i = j;
      }
      return blocks;
    }

    // Block kinds where pressing Enter at the end of the text starts a new
    // section below instead of inserting a newline inside the block.
    const NEW_SECTION_KINDS = new Set(['paragraph', 'heading', 'quote', 'table', 'hr']);

    function parseListItems(text) {
      const lines = text.split('\n');
      const items = [];
      for (let li = 0; li < lines.length; li++) {
        const line = lines[li];
        const m = ITEM_RE.exec(line);
        if (m) {
          let content = m[4];
          let task = null;
          const tm = /^\[([ xX])\]\s*/.exec(content);
          if (tm) {
            task = tm[1].toLowerCase() === 'x';
            content = content.slice(tm[0].length);
          }
          items.push({
            indent: m[1].length,
            marker: m[2],
            ordered: /^\d/.test(m[2]),
            task,
            line: li,
            text: [content],
          });
        } else if (items.length && /^\s+\S/.test(line)) {
          items[items.length - 1].text.push(line.trim());
        }
      }
      return items;
    }

    function parseTable(text) {
      const lines = text.split('\n');
      const splitRow = (line) => {
        let s = line.trim();
        if (s.startsWith('|')) s = s.slice(1);
        if (s.endsWith('|')) s = s.slice(0, -1);
        const cells = [];
        let cur = '';
        for (let k = 0; k < s.length; k++) {
          const c = s[k];
          if (c === '\\' && s[k + 1] === '|') {
            cur += '|';
            k++;
            continue;
          }
          if (c === '|') {
            cells.push(cur.trim());
            cur = '';
            continue;
          }
          cur += c;
        }
        cells.push(cur.trim());
        return cells;
      };
      const header = splitRow(lines[0]);
      const delim = lines.length > 1 ? splitRow(lines[1]) : [];
      const align = delim.map((c) => {
        const l = c.startsWith(':');
        const r = c.endsWith(':');
        return l && r ? 'center' : r ? 'right' : l ? 'left' : '';
      });
      const rows = lines.slice(2).map(splitRow);
      return { header, align, rows };
    }

    /* ========================= rendered block DOM ========================= */

    const CALLOUT_LABELS = {
      note: 'Note',
      tip: 'Tip',
      warning: 'Warning',
      important: 'Important',
      caution: 'Caution',
      danger: 'Danger',
    };

    /* ====================== vendored renderers (lazy) ======================= */

    // KaTeX typesetting is loaded on demand the first time math appears in a
    // document; waiting editors are re-rendered once the library is ready.
    let katexLib = null;
    let katexPromise = null;
    const katexWaiters = new Set();
    // Set while renderBlockEl runs so appendInline can reach the owning editor.
    let currentRenderEditor = null;

    // Some host environments (e.g. sandboxed harnesses) hand the factory a
    // module facade without chunk support. Math and diagrams then stay as
    // styled source instead of breaking the editor mount with a TypeError.
    let chunkSupportWarned = false;
    function hasChunkSupport() {
      return !!require && typeof require.async === 'function';
    }
    function warnChunkSupport() {
      if (chunkSupportWarned) return;
      chunkSupportWarned = true;
      try {
        console.warn('[plainmark] module loader has no require.async — math and diagrams will render as source');
      } catch (e) { /* console unavailable */ }
    }

    function ensureKatex(editor) {
      if (katexLib) return;
      if (editor && typeof editor.renderAll === 'function') katexWaiters.add(editor);
      if (katexPromise) return;
      if (!hasChunkSupport()) { warnChunkSupport(); return; }
      katexPromise = require.async('./client.katex.js').then(
        (mod) => {
          katexLib = (mod && mod.katex) || globalThis.katex || null;
        },
        () => { katexLib = null; }
      ).then(() => {
        const pending = Array.from(katexWaiters);
        katexWaiters.clear();
        for (const ed of pending) {
          try {
            ed.renderAll();
            if (ed.activeIndex >= 0) {
              const el = ed.activeEl && ed.activeEl();
              if (el) el.focus({ preventScroll: true });
            }
          } catch (e) { /* editor was disposed while loading */ }
        }
      });
    }

    // Mermaid diagrams render asynchronously; results are cached by source text
    // so unchanged diagrams re-render synchronously on every block redraw.
    let mermaidLib = null;
    let mermaidPromise = null;
    const mermaidCache = new Map();
    let mermaidSeq = 0;

    function ensureMermaid() {
      if (mermaidLib) return Promise.resolve(mermaidLib);
      if (!mermaidPromise) {
        if (!hasChunkSupport()) {
          warnChunkSupport();
          mermaidPromise = Promise.resolve(null);
        } else {
          mermaidPromise = require.async('./client.mermaid.js').then(
            (mod) => {
              mermaidLib = (mod && mod.mermaid) || globalThis.mermaid || null;
              if (mermaidLib && typeof mermaidLib.initialize === 'function') {
                try { mermaidLib.initialize({ startOnLoad: false, securityLevel: 'strict' }); } catch (e) { /* keep defaults */ }
              }
              return mermaidLib;
            },
            () => { mermaidLib = null; return null; }
          );
        }
      }
      return mermaidPromise;
    }

    function codePreEl(contentLines, lang) {
      const pre = document.createElement('pre');
      pre.className = 'plainmark-block plainmark-codeblock';
      const code = document.createElement('code');
      if (lang) code.className = 'language-' + lang;
      code.textContent = contentLines.join('\n');
      pre.appendChild(code);
      return pre;
    }

    function appendDiagramError(wrap, message, t) {
      const note = document.createElement('div');
      note.className = 'plainmark-diagram-error';
      note.textContent = t('diagramError') + ': ' + message;
      wrap.appendChild(note);
    }

    function renderMermaidBlock(src, fallbackEl, t) {
      const wrap = document.createElement('div');
      wrap.className = 'plainmark-block plainmark-diagram';
      const target = document.createElement('div');
      target.className = 'plainmark-diagram-svg';
      wrap.appendChild(target);
      const cached = mermaidCache.get(src);
      if (cached && cached.svg) {
        target.innerHTML = cached.svg;
        return wrap;
      }
      if (cached && cached.error) {
        appendDiagramError(wrap, cached.error, t);
        return wrap;
      }
      target.textContent = t('diagramRendering');
      void fillMermaid(wrap, target, src, t, fallbackEl);
      return wrap;
    }

    async function fillMermaid(wrap, target, src, t, fallbackEl) {
      const lib = await ensureMermaid();
      if (!lib) {
        if (wrap.parentNode) wrap.replaceWith(fallbackEl);
        return;
      }
      const cached = mermaidCache.get(src);
      if (cached && (cached.svg || cached.error)) {
        applyMermaidOutcome(wrap, target, cached, t);
        return;
      }
      const id = 'plainmark-mmd-' + String(++mermaidSeq);
      let outcome;
      try {
        const res = await lib.render(id, src);
        outcome = { svg: (res && res.svg) || '' };
      } catch (err) {
        outcome = { error: err && err.message ? String(err.message) : String(err) };
      }
      if (!outcome.svg && !outcome.error) outcome = { error: 'empty render result' };
      if (mermaidCache.size > 120) mermaidCache.delete(mermaidCache.keys().next().value);
      mermaidCache.set(src, outcome);
      if (!wrap.isConnected) return;
      applyMermaidOutcome(wrap, target, outcome, t);
    }

    function applyMermaidOutcome(wrap, target, outcome, t) {
      const existing = wrap.querySelector('.plainmark-diagram-error');
      if (existing) existing.remove();
      target.textContent = '';
      if (outcome.svg) {
        target.innerHTML = outcome.svg;
        return;
      }
      appendDiagramError(wrap, outcome.error || 'unknown error', t);
    }

    function renderBlockEl(block, editor) {
      const t = editor && editor.t ? editor.t : (k) => k;
      currentRenderEditor = editor || null;
      switch (block.kind) {
        case 'heading': {
          const el = document.createElement('h' + block.level);
          el.className = 'plainmark-block plainmark-heading';
          appendInline(el, block.text.replace(/^ {0,3}#{1,6}\s+/, ''));
          return el;
        }
        case 'paragraph': {
          const el = document.createElement('p');
          el.className = 'plainmark-block plainmark-paragraph';
          appendInline(el, block.text);
          return el;
        }
        case 'quote': {
          const lines = block.text.split('\n');
          const cm = /^ {0,3}>\s*\[!(\w+)\]([+-]?)\s*(.*)$/.exec(lines[0]);
          if (cm) {
            const wrap = document.createElement('div');
            wrap.className = 'plainmark-block plainmark-callout plainmark-callout-' + cm[1].toLowerCase();
            const head = document.createElement('div');
            head.className = 'plainmark-callout-title';
            head.textContent = CALLOUT_LABELS[cm[1].toLowerCase()] || cm[1];
            if (cm[3]) appendInline(head, cm[3]);
            wrap.appendChild(head);
            const bodyLines = lines.slice(1).map((l) => l.replace(/^ {0,3}>\s?/, ''));
            const body = document.createElement('div');
            body.className = 'plainmark-callout-body';
            appendInline(body, bodyLines.join('\n'));
            wrap.appendChild(body);
            return wrap;
          }
          const bq = document.createElement('blockquote');
          bq.className = 'plainmark-block plainmark-blockquote';
          appendInline(bq, lines.map((l) => l.replace(/^ {0,3}>\s?/, '')).join('\n'));
          return bq;
        }
        case 'list': {
          const items = parseListItems(block.text);
          const wrap = document.createElement('div');
          wrap.className = 'plainmark-block plainmark-listblock';
          const stack = [];
          let rootList = null;
          let currentLi = null;
          for (const item of items) {
            while (stack.length && item.indent < stack[stack.length - 1].indent) stack.pop();
            if (!stack.length) {
              if (!rootList) {
                rootList = document.createElement(item.ordered ? 'ol' : 'ul');
                rootList.className = item.ordered ? 'plainmark-ol' : 'plainmark-ul';
                wrap.appendChild(rootList);
              }
              stack.push({ indent: item.indent, listEl: rootList });
            } else {
              const top = stack[stack.length - 1];
              if (item.indent > top.indent && currentLi) {
                const sub = document.createElement(item.ordered ? 'ol' : 'ul');
                sub.className = item.ordered ? 'plainmark-ol' : 'plainmark-ul';
                currentLi.appendChild(sub);
                stack.push({ indent: item.indent, listEl: sub });
              }
            }
            const li = document.createElement('li');
            li.className = 'plainmark-li';
            if (item.task !== null) {
              const cb = document.createElement('input');
              cb.type = 'checkbox';
              cb.className = 'plainmark-task-checkbox';
              cb.checked = item.task;
              cb.setAttribute('aria-label', t('taskToggle'));
              cb.addEventListener('change', () => editor.toggleTask(block, item, cb.checked));
              li.appendChild(cb);
            }
            const span = document.createElement('span');
            span.className = item.task !== null ? 'plainmark-task-text' : 'plainmark-li-text';
            appendInline(span, item.text.join(' '));
            li.appendChild(span);
            stack[stack.length - 1].listEl.appendChild(li);
            currentLi = li;
          }
          return wrap;
        }
        case 'code': {
          const lines = block.text.split('\n');
          let content = lines;
          if (content.length && FENCE_RE.test(content[0])) content = content.slice(1);
          if (content.length && /^ {0,3}(`{3,}|~{3,})\s*$/.test(content[content.length - 1])) {
            content = content.slice(0, -1);
          }
          if ((block.lang || '').toLowerCase() === 'mermaid' && !(editor && editor.exporting)) {
            return renderMermaidBlock(content.join('\n'), codePreEl(content, block.lang), t);
          }
          return codePreEl(content, block.lang);
        }
        case 'math': {
          const lines = block.text.split('\n');
          let content = lines;
          if (content.length && /^\s*\$\$/.test(content[0])) content = content.slice(0, content[0].trim() === '$$' ? 1 : content.length);
          if (content.length && /^\s*\$\$\s*$/.test(content[content.length - 1])) content = content.slice(0, -1);
          const tex = content.join('\n').replace(/^\s*\$\$|\$\$\s*$/g, '').trim();
          const div = document.createElement('div');
          if (katexLib && !(editor && editor.exporting)) {
            div.className = 'plainmark-block plainmark-mathblock plainmark-mathblock-rendered';
            try {
              div.innerHTML = katexLib.renderToString(tex, { displayMode: true, throwOnError: false, output: 'html' });
              return div;
            } catch (e) { /* typesetting failed; show the source instead */ }
          } else if (!katexLib) {
            ensureKatex(editor);
          }
          div.className = 'plainmark-block plainmark-mathblock';
          div.textContent = tex;
          return div;
        }
        case 'table': {
          const { header, align, rows } = parseTable(block.text);
          const table = document.createElement('table');
          table.className = 'plainmark-block plainmark-table';
          const thead = document.createElement('thead');
          const htr = document.createElement('tr');
          header.forEach((cell, ci) => {
            const th = document.createElement('th');
            if (align[ci]) th.style.textAlign = align[ci];
            appendInline(th, cell);
            htr.appendChild(th);
          });
          thead.appendChild(htr);
          table.appendChild(thead);
          const tbody = document.createElement('tbody');
          for (const row of rows) {
            const tr = document.createElement('tr');
            row.forEach((cell, ci) => {
              const td = document.createElement('td');
              if (align[ci]) td.style.textAlign = align[ci];
              appendInline(td, cell);
              tr.appendChild(td);
            });
            tbody.appendChild(tr);
          }
          table.appendChild(tbody);
          return table;
        }
        case 'hr': {
          const hr = document.createElement('hr');
          hr.className = 'plainmark-block plainmark-hr';
          return hr;
        }
        case 'frontmatter': {
          const wrap = document.createElement('div');
          wrap.className = 'plainmark-block plainmark-frontmatter';
          const title = document.createElement('div');
          title.className = 'plainmark-frontmatter-title';
          title.textContent = t('frontmatter');
          wrap.appendChild(title);
          const dl = document.createElement('dl');
          dl.className = 'plainmark-frontmatter-list';
          const lines = block.text.split('\n').slice(1, -1);
          for (const line of lines) {
            const m = /^([\w.-]+)\s*:\s*(.*)$/.exec(line.trim());
            if (m) {
              const dt = document.createElement('dt');
              dt.textContent = m[1];
              const dd = document.createElement('dd');
              dd.textContent = m[2].replace(/^["']|["']$/g, '');
              dl.appendChild(dt);
              dl.appendChild(dd);
            } else if (line.trim()) {
              const dd = document.createElement('dd');
              dd.textContent = line.trim();
              dl.appendChild(dd);
            }
          }
          wrap.appendChild(dl);
          return wrap;
        }
        case 'footnote-def': {
          const p = document.createElement('p');
          p.className = 'plainmark-block plainmark-footnote';
          const m = /^ {0,3}\[\^([^\]\s]+)\]:\s*([\s\S]*)$/.exec(block.text);
          if (m) {
            const sup = document.createElement('sup');
            sup.className = 'plainmark-fnref';
            sup.textContent = m[1];
            p.appendChild(sup);
            appendInline(p, ' ' + m[2]);
          } else {
            appendInline(p, block.text);
          }
          return p;
        }
        default: {
          const el = document.createElement('p');
          el.className = 'plainmark-block plainmark-paragraph';
          appendInline(el, block.text);
          return el;
        }
      }
    }

    /* ============================ caret helpers =========================== */

    function textOffsetIn(rootEl, node, offset) {
      let count = 0;
      const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      let n;
      while ((n = walker.nextNode())) {
        if (n === node) {
          if (n.nodeType === 3) count += offset;
          break;
        }
        if (n.nodeType === 3) count += n.textContent.length;
        else if (n.tagName === 'BR') count += 1;
      }
      return count;
    }

    function getCaretOffset(el) {
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) return 0;
      const r = sel.getRangeAt(0);
      if (!el.contains(r.endContainer)) return 0;
      return textOffsetIn(el, r.endContainer, r.endOffset);
    }

    function setSelectionIn(el, start, end) {
      const sel = window.getSelection();
      if (!sel) return;
      const range = document.createRange();
      let placed = false;
      let remaining = start;
      let endPlaced = false;
      let endRemaining = end;
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      let n;
      while ((n = walker.nextNode())) {
        if (n.nodeType === 3) {
          if (!placed && remaining <= n.textContent.length) {
            range.setStart(n, remaining);
            placed = true;
          }
          if (placed && !endPlaced && endRemaining <= n.textContent.length) {
            range.setEnd(n, endRemaining);
            endPlaced = true;
            break;
          }
          if (placed) remaining -= n.textContent.length;
          if (placed) endRemaining -= n.textContent.length;
        } else if (n.tagName === 'BR') {
          if (!placed && remaining <= 0) {
            range.setStartBefore(n);
            placed = true;
          }
          if (placed && !endPlaced && endRemaining <= 0) {
            range.setEndBefore(n);
            endPlaced = true;
            break;
          }
          if (placed) remaining -= 1;
          if (placed) endRemaining -= 1;
        }
      }
      if (!placed) {
        range.selectNodeContents(el);
        range.collapse(true);
      }
      if (!endPlaced) range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }

    function setCaret(el, offset) {
      setSelectionIn(el, offset, offset);
    }

    function lineColOffset(text, line, col) {
      const lines = text.split('\n');
      if (line >= lines.length) return text.length;
      let off = 0;
      for (let k = 0; k < line; k++) off += lines[k].length + 1;
      off += Math.min(col, lines[line].length);
      return off;
    }

    /* ============================== editor =============================== */

    class Editor {
      constructor(root, callbacks) {
        this.root = root;
        this.cb = callbacks || {};
        this.t = (k) => k;
        this.source = '';
        this.blocks = [];
        this.activeIndex = -1;
        this.fileName = 'untitled.md';
        this.focusMode = false;
        this.typewriter = false;
        this._saveTimer = 0;
        this._binds = [];
        const bind = (type, fn) => {
          root.addEventListener(type, fn);
          this._binds.push([type, fn]);
        };
        this._handleInput = this._handleInput.bind(this);
        this._handleKeydown = this._handleKeydown.bind(this);
        this._handleMousedown = this._handleMousedown.bind(this);
        this._handleFocusout = this._handleFocusout.bind(this);
        this._handlePaste = this._handlePaste.bind(this);
        this._prevent = (e) => e.preventDefault();
        bind('input', this._handleInput);
        bind('keydown', this._handleKeydown);
        bind('mousedown', this._handleMousedown);
        bind('focusout', this._handleFocusout);
        bind('paste', this._handlePaste);
        bind('dragover', this._prevent);
        bind('drop', this._prevent);
      }

      dispose() {
        clearTimeout(this._saveTimer);
        for (const [type, fn] of this._binds) this.root.removeEventListener(type, fn);
        this._binds = [];
      }

      setT(t) {
        this.t = typeof t === 'function' ? t : (k) => k;
      }

      activeEl() {
        if (this.activeIndex < 0) return null;
        const el = this.root.children[this.activeIndex];
        return el && el.dataset && el.dataset.idx === String(this.activeIndex) ? el : null;
      }

      load() {
        let restored = null;
        try {
          restored = JSON.parse(localStorage.getItem(LAST_KEY) || 'null');
        } catch (e) {
          restored = null;
        }
        if (restored && typeof restored.source === 'string') {
          this.fileName = restored.name || 'untitled.md';
          this.setSource(restored.source);
        } else {
          this.setSource(welcomeDoc());
        }
      }

      setSource(source) {
        this.source = source;
        this.blocks = parseBlocks(source);
        this.activeIndex = -1;
        this.renderAll();
        this._emit();
        this._save();
      }

      renderAll() {
        const root = this.root;
        root.textContent = '';
        this.blocks.forEach((block, idx) => {
          let el;
          if (idx === this.activeIndex) {
            el = this._rawEl(block);
          } else {
            try {
              el = renderBlockEl(block, this);
            } catch (e) {
              // A block whose renderer fails must not take down the whole
              // document; fall back to an editable source view of the block.
              el = this._rawEl(block);
              el.title = 'render error: ' + (e && e.message ? e.message : String(e));
              el.classList.add('plainmark-render-error');
            }
          }
          el.dataset.idx = String(idx);
          root.appendChild(el);
        });
      }

      _rawEl(block) {
        const el = document.createElement('div');
        el.className = 'plainmark-block plainmark-raw plainmark-raw-' + block.kind;
        el.contentEditable = 'true';
        el.spellcheck = true;
        el.setAttribute('role', 'textbox');
        el.setAttribute('aria-multiline', 'true');
        el.textContent = block.text;
        return el;
      }

      activate(idx, caretOffset) {
        // Clicking away from an untouched empty new section discards it.
        if (this.activeIndex >= 0 && this.activeIndex !== idx) {
          const ab = this.blocks[this.activeIndex];
          if (ab && ab.ephemeral && ab.text === '') {
            const oldIdx = this.activeIndex;
            this._dropEphemeral();
            if (oldIdx < idx) idx -= 1;
            if (idx < 0 || idx >= this.blocks.length) return;
          }
        }
        if (idx < 0 || idx >= this.blocks.length) return;
        if (idx === this.activeIndex) {
          const el = this.activeEl();
          if (el && caretOffset != null) {
            el.focus({ preventScroll: true });
            setCaret(el, Math.min(caretOffset, this.blocks[idx].text.length));
          }
          return;
        }
        const prev = this.activeIndex;
        this.activeIndex = idx;
        if (prev >= 0 && this.root.children[prev]) {
          const rendered = renderBlockEl(this.blocks[prev], this);
          rendered.dataset.idx = String(prev);
          this.root.replaceChild(rendered, this.root.children[prev]);
        }
        const el = this._rawEl(this.blocks[idx]);
        el.dataset.idx = String(idx);
        if (this.root.children[idx]) this.root.replaceChild(el, this.root.children[idx]);
        else this.root.appendChild(el);
        el.focus({ preventScroll: true });
        if (caretOffset != null) setCaret(el, Math.min(caretOffset, this.blocks[idx].text.length));
        this._afterActivate();
      }

      deactivate() {
        if (this.activeIndex < 0) return;
        const idx = this.activeIndex;
        const blk = this.blocks[idx];
        // An untouched empty new section that lost focus is discarded entirely.
        if (blk && blk.ephemeral && blk.text === '') {
          this._dropEphemeral();
          return;
        }
        this.activeIndex = -1;
        const el = renderBlockEl(this.blocks[idx], this);
        el.dataset.idx = String(idx);
        if (this.root.children[idx]) this.root.replaceChild(el, this.root.children[idx]);
        this._save();
      }

      focusBlock(idx) {
        this.activate(idx, 0);
        const el = this.activeEl();
        if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }

      setFocusMode(on) {
        this.focusMode = !!on;
        this.root.classList.toggle('plainmark-focusmode', this.focusMode);
      }

      setTypewriter(on) {
        this.typewriter = !!on;
      }

      setFileName(name) {
        this.fileName = name && name.trim() ? name.trim() : 'untitled.md';
        this._save();
      }

      /* ------------------------- event handlers ------------------------- */

      _handleMousedown(e) {
        if (e.button !== 0) return;
        const target = e.target;
        if (!target || !target.closest) return;
        if (target.closest('.plainmark-task-checkbox')) return;
        const el = target.closest('[data-idx]');
        if (!el) return;
        const idx = parseInt(el.dataset.idx, 10);
        if (isNaN(idx) || idx < 0 || idx >= this.blocks.length) return;
        if (idx === this.activeIndex) return;
        e.preventDefault();
        this.activate(idx, this._clickOffset(e, el, idx));
      }

      _clickOffset(e, el, idx) {
        const raw = this.blocks[idx].text;
        let renderedOff = 0;
        try {
          let range = null;
          if (document.caretRangeFromPoint) range = document.caretRangeFromPoint(e.clientX, e.clientY);
          else if (document.caretPositionFromPoint) {
            const p = document.caretPositionFromPoint(e.clientX, e.clientY);
            if (p) {
              range = document.createRange();
              range.setStart(p.offsetNode, p.offset);
            }
          }
          if (range && el.contains(range.startContainer)) {
            renderedOff = textOffsetIn(el, range.startContainer, range.startOffset);
          }
        } catch (err) {
          renderedOff = 0;
        }
        const block = this.blocks[idx];
        if (block.kind === 'heading') {
          return Math.min(renderedOff + block.level + 1, raw.length);
        }
        const renderedLen = Math.max(1, el.textContent.length);
        return Math.min(Math.round((renderedOff / renderedLen) * raw.length), raw.length);
      }

      _handleFocusout(e) {
        const target = e.target;
        if (!target || !target.dataset) return;
        if (target.dataset.idx !== String(this.activeIndex)) return;
        if (!target.isConnected) return;
        if (this.root.contains(e.relatedTarget)) return;
        this.deactivate();
      }

      _handlePaste(e) {
        e.preventDefault();
        const dt = e.clipboardData || window.clipboardData;
        const text = dt ? dt.getData('text/plain') : '';
        if (!text) return;
        if (this.activeIndex < 0 && this.blocks.length) this.activate(0, 0);
        document.execCommand('insertText', false, text);
      }

      _handleKeydown(e) {
        const el = this.activeEl();
        if (!el) return;
        const idx = this.activeIndex;
        const block = this.blocks[idx];
        if (!block) return;

        if ((e.ctrlKey || e.metaKey) && !e.altKey) {
          const k = e.key.toLowerCase();
          if (k === 'b') {
            e.preventDefault();
            this.wrapSelection('**', '**');
            return;
          }
          if (k === 'i') {
            e.preventDefault();
            this.wrapSelection('*', '*');
            return;
          }
          if (k === 'k') {
            e.preventDefault();
            this.insertLink();
            return;
          }
        }

        if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
          if (block.kind === 'list' && this._continueList(e, el, idx, block)) return;
          if (this._newSectionAtEnd(e, el, idx, block)) return;
          e.preventDefault();
          document.execCommand('insertText', false, '\n');
          return;
        }
        if (e.key === 'Tab' && block.kind === 'list') {
          e.preventDefault();
          this._indentList(e.shiftKey, el, idx, block);
          return;
        }
        if (e.key === 'Backspace' && !e.isComposing && block.ephemeral && block.text === '') {
          e.preventDefault();
          this._cancelEphemeral(idx);
          return;
        }
        if (e.key === 'Backspace' && block.kind === 'list') {
          if (this._backspaceList(el, idx, block)) return;
        }
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          setTimeout(() => this._afterActivate(), 0);
        }
      }

      _caretLineCol(el) {
        const text = el.innerText;
        const off = getCaretOffset(el);
        let line = 0;
        let lastNl = -1;
        for (let k = 0; k < off && k < text.length; k++) {
          if (text[k] === '\n') {
            line++;
            lastNl = k;
          }
        }
        return { line, col: Math.max(0, off - lastNl - 1) };
      }

      _continueList(e, el, idx, block) {
        const caret = this._caretLineCol(el);
        const lines = block.text.split('\n');
        const line = lines[caret.line];
        if (line == null) return false;
        const m = ITEM_RE.exec(line);
        if (!m) return false;
        const content = m[4];
        if (content.trim() === '') {
          e.preventDefault();
          const newLines = lines.slice();
          newLines[caret.line] = m[1];
          this._replaceBlockText(idx, newLines.join('\n'), { line: caret.line, col: m[1].length });
          return true;
        }
        e.preventDefault();
        let marker = m[2];
        if (/^\d/.test(marker)) marker = String(parseInt(marker, 10) + 1) + marker.slice(-1);
        let taskPrefix = '';
        const tm = /^\[([ xX])\]\s*/.exec(content);
        if (tm) taskPrefix = '[ ] ';
        document.execCommand('insertText', false, '\n' + m[1] + marker + m[3] + taskPrefix);
        return true;
      }

      _indentList(shift, el, idx, block) {
        const caret = this._caretLineCol(el);
        const lines = block.text.split('\n');
        const line = lines[caret.line];
        if (line == null) return;
        if (shift) {
          const removed = (line.match(/^ {1,2}/) || [''])[0].length;
          lines[caret.line] = line.slice(removed);
          this._replaceBlockText(idx, lines.join('\n'), {
            line: caret.line,
            col: Math.max(0, caret.col - removed),
          });
        } else {
          lines[caret.line] = '  ' + line;
          this._replaceBlockText(idx, lines.join('\n'), { line: caret.line, col: caret.col + 2 });
        }
      }

      _backspaceList(el, idx, block) {
        const caret = this._caretLineCol(el);
        const lines = block.text.split('\n');
        const line = lines[caret.line];
        if (line == null) return false;
        if (caret.col === 0 && /^ {2,}/.test(line)) {
          const removed = (line.match(/^ {1,2}/) || [''])[0].length;
          lines[caret.line] = line.slice(removed);
          this._replaceBlockText(idx, lines.join('\n'), { line: caret.line, col: 0 });
          return true;
        }
        const m = ITEM_RE.exec(line);
        if (m && caret.col === m[1].length + m[2].length + m[3].length && m[4].trim() === '') {
          lines[caret.line] = m[1];
          this._replaceBlockText(idx, lines.join('\n'), { line: caret.line, col: m[1].length });
          return true;
        }
        return false;
      }

      // Enter at the end of a section's text starts a fresh section below it.
      _newSectionAtEnd(e, el, idx, block) {
        if (e.isComposing) return false;
        if (!NEW_SECTION_KINDS.has(block.kind)) return false;
        const sel = window.getSelection ? window.getSelection() : null;
        if (sel && !sel.isCollapsed) return false;
        const text = el.innerText;
        if (getCaretOffset(el) !== text.length) return false;
        e.preventDefault();
        if (block.ephemeral && block.text === '') {
          this._cancelEphemeral(idx);
          return true;
        }
        this._insertSectionAfter(idx);
        return true;
      }

      _insertSectionAfter(idx) {
        const b = this.blocks[idx];
        const lines = this.source.split('\n');
        // Three blank lines go in after the section: the middle one becomes the
        // caret position (a temporary empty paragraph); the two outer ones make
        // sure blank-line separators exist on both sides once text is typed in.
        const inserted = lines.slice(0, b.end + 1).concat('', '', '').concat(lines.slice(b.end + 1));
        this.source = inserted.join('\n');
        this.blocks.splice(idx + 1, 0, {
          kind: 'paragraph',
          text: '',
          start: b.end + 2,
          end: b.end + 2,
          ephemeral: true,
        });
        for (let k = idx + 2; k < this.blocks.length; k++) {
          this.blocks[k].start += 3;
          this.blocks[k].end += 3;
        }
        this.renderAll();
        this.activate(idx + 1, 0);
        const el = this.activeEl();
        if (el) el.scrollIntoView({ block: 'nearest' });
        this._emit();
        this._saveSoon();
      }

      // Remove the placeholder lines of an untouched empty new section,
      // restoring the source exactly as it was before the section was created.
      _dropEphemeral() {
        const idx = this.activeIndex;
        const b = idx >= 0 ? this.blocks[idx] : null;
        if (!b || !b.ephemeral) {
          this.activeIndex = -1;
          return;
        }
        const lines = this.source.split('\n');
        this.source = lines.slice(0, b.start - 1).concat(lines.slice(b.end + 2)).join('\n');
        this.blocks = parseBlocks(this.source);
        this.activeIndex = -1;
        this.renderAll();
        this._emit();
        this._save();
      }

      // Enter/Backspace inside an untouched empty new section cancels it and
      // puts the caret back at the end of the section above.
      _cancelEphemeral(idx) {
        this.activeIndex = idx;
        this._dropEphemeral();
        const prev = idx - 1;
        if (prev >= 0 && this.blocks[prev]) {
          this.activate(prev, this.blocks[prev].text.length);
        }
      }

      _handleInput() {
        const el = this.activeEl();
        if (!el) return;
        const idx = this.activeIndex;
        const block = this.blocks[idx];
        if (!block) return;
        const newRaw = el.innerText;
        if (newRaw === block.text) return;
        const caret = this._caretLineCol(el);
        const newSource = this._spliceSource(idx, newRaw);
        this._applySource(newSource, caret, idx);
      }

      _spliceSource(idx, newRaw) {
        const lines = this.source.split('\n');
        const b = this.blocks[idx];
        const newLines = newRaw.split('\n');
        return lines.slice(0, b.start).concat(newLines, lines.slice(b.end + 1)).join('\n');
      }

      _replaceBlockText(idx, newRaw, caret) {
        this._applySource(this._spliceSource(idx, newRaw), caret, idx);
      }

      _applySource(newSource, caret, prevIdx) {
        const oldBlocks = this.blocks;
        const newBlocks = parseBlocks(newSource);
        this.source = newSource;
        this.blocks = newBlocks;

        let targetIdx = -1;
        let targetLine = 0;
        let targetCol = 0;
        const hasCaret = caret != null && prevIdx >= 0 && oldBlocks[prevIdx] != null;
        if (hasCaret) {
          const globalLine = oldBlocks[prevIdx].start + caret.line;
          targetIdx = newBlocks.findIndex((b) => globalLine >= b.start && globalLine <= b.end);
          if (targetIdx < 0) {
            targetIdx = newBlocks.findIndex((b) => b.start > globalLine);
            if (targetIdx < 0) targetIdx = newBlocks.length - 1;
            if (targetIdx >= 0) {
              targetLine = Math.max(0, globalLine - newBlocks[targetIdx].start);
              targetCol = 0;
            } else {
              hasCaret = false;
            }
          } else {
            targetLine = globalLine - newBlocks[targetIdx].start;
            targetCol = caret.col;
          }
        }

        const sameShape = newBlocks.length === oldBlocks.length &&
          newBlocks.every((b, i) => b.kind === oldBlocks[i].kind && b.start === oldBlocks[i].start && b.end === oldBlocks[i].end);
        if (sameShape && (!hasCaret || targetIdx === prevIdx) &&
            newBlocks.every((b, i) => i === prevIdx || b.text === oldBlocks[i].text)) {
          // Only the active block's text changed; the DOM already mirrors it.
          this._emit();
          this._saveSoon();
          return;
        }

        this.activeIndex = hasCaret ? targetIdx : -1;
        this.renderAll();
        if (hasCaret && this.activeIndex >= 0) {
          const el = this.activeEl();
          if (el) {
            el.focus({ preventScroll: true });
            setCaret(el, lineColOffset(this.blocks[this.activeIndex].text, targetLine, targetCol));
            this._afterActivate();
          }
        }
        this._emit();
        this._saveSoon();
      }

      /* --------------------------- commands ----------------------------- */

      command(name) {
        switch (name) {
          case 'h1':
          case 'h2':
          case 'h3':
          case 'h4':
            this._prefixLine('#'.repeat(Number(name[1])) + ' ');
            break;
          case 'bold':
            this.wrapSelection('**', '**');
            break;
          case 'italic':
            this.wrapSelection('*', '*');
            break;
          case 'strike':
            this.wrapSelection('~~', '~~');
            break;
          case 'code':
            this.wrapSelection('`', '`');
            break;
          case 'link':
            this.insertLink();
            break;
          case 'quote':
            this._prefixLine('> ');
            break;
          case 'ul':
            this._prefixLine('- ');
            break;
          case 'ol':
            this._prefixLine('1. ');
            break;
          case 'task':
            this._prefixLine('- [ ] ');
            break;
          case 'hr':
            this._insertBlockText('\n---\n');
            break;
          case 'codeblock':
            this._insertBlockText('\n```\ncode\n```\n');
            break;
          case 'table':
            this._insertBlockText('\n| Column | Column |\n| --- | --- |\n| cell | cell |\n');
            break;
          case 'math':
            this._insertBlockText('\n$$\nE = mc^2\n$$\n');
            break;
          default:
            break;
        }
      }

      wrapSelection(open, close) {
        const el0 = this.activeEl();
        if (!el0) return;
        const sel = window.getSelection();
        const text = sel && sel.rangeCount ? sel.toString() : '';
        document.execCommand('insertText', false, text ? open + text + close : open + close);
        const el = this.activeEl();
        if (!el) return;
        if (text) {
          const off = getCaretOffset(el);
          const start = off - close.length - text.length;
          setSelectionIn(el, Math.max(0, start), Math.max(0, start) + text.length);
        } else {
          const off = getCaretOffset(el);
          setCaret(el, Math.max(0, off - close.length));
        }
      }

      insertLink() {
        const el0 = this.activeEl();
        if (!el0) return;
        const sel = window.getSelection();
        const text = sel && sel.rangeCount ? sel.toString() : '';
        const label = text || 'link';
        document.execCommand('insertText', false, '[' + label + '](https://)');
        const el = this.activeEl();
        if (!el) return;
        const off = getCaretOffset(el);
        setSelectionIn(el, Math.max(0, off - 9), Math.max(0, off - 1));
      }

      _prefixLine(marker) {
        const el = this.activeEl();
        if (!el) return;
        const idx = this.activeIndex;
        const block = this.blocks[idx];
        if (!block) return;
        const caret = this._caretLineCol(el);
        const lines = block.text.split('\n');
        const line = lines[caret.line];
        if (line == null) return;
        const hashRe = /^ {0,3}#{1,6}\s+/;
        if (marker.startsWith('#')) {
          const level = marker.replace(/ /g, '').length;
          const m = hashRe.exec(line);
          if (m && m[0].trim().length === level) {
            lines[caret.line] = line.replace(hashRe, '');
            this._replaceBlockText(idx, lines.join('\n'), {
              line: caret.line,
              col: Math.max(0, caret.col - m[0].length),
            });
          } else {
            lines[caret.line] = marker + line.replace(hashRe, '');
            this._replaceBlockText(idx, lines.join('\n'), {
              line: caret.line,
              col: caret.col + marker.length - (m ? m[0].length : 0),
            });
          }
          return;
        }
        if (line.startsWith(marker)) {
          lines[caret.line] = line.slice(marker.length);
          this._replaceBlockText(idx, lines.join('\n'), {
            line: caret.line,
            col: Math.max(0, caret.col - marker.length),
          });
        } else {
          lines[caret.line] = marker + line;
          this._replaceBlockText(idx, lines.join('\n'), {
            line: caret.line,
            col: caret.col + marker.length,
          });
        }
      }

      _insertBlockText(text) {
        const el = this.activeEl();
        if (!el) return;
        document.execCommand('insertText', false, text);
      }

      toggleTask(block, item, checked) {
        const absLine = block.start + item.line;
        const lines = this.source.split('\n');
        if (absLine < 0 || absLine >= lines.length) return;
        lines[absLine] = lines[absLine].replace(/\[([ xX])\]/, checked ? '[x]' : '[ ]');
        const newSource = lines.join('\n');
        const el = this.activeEl();
        const caret = el ? this._caretLineCol(el) : null;
        this._applySource(newSource, caret, el ? this.activeIndex : -1);
      }

      /* -------------------------- find & replace ------------------------ */

      findMatches(query, useRegex) {
        if (!query) return [];
        const matches = [];
        let re = null;
        if (useRegex) {
          re = safeRegex(query);
          if (!re) return [];
        }
        this.blocks.forEach((block, bi) => {
          const text = block.text;
          if (re) {
            const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
            let m;
            while ((m = g.exec(text)) && matches.length < 500) {
              matches.push({ blockIdx: bi, start: m.index, end: m.index + m[0].length });
              if (m.index === g.lastIndex) g.lastIndex++;
            }
          } else {
            let pos = text.indexOf(query);
            while (pos >= 0 && matches.length < 500) {
              matches.push({ blockIdx: bi, start: pos, end: pos + query.length });
              pos = text.indexOf(query, pos + 1);
            }
          }
        });
        return matches;
      }

      gotoMatch(match) {
        const block = this.blocks[match.blockIdx];
        if (!block) return;
        this.activate(match.blockIdx, match.start);
        const el = this.activeEl();
        if (el) setSelectionIn(el, match.start, match.end);
        if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }

      replaceAll(query, replacement, useRegex) {
        if (!query) return 0;
        let count = 0;
        let newSource;
        if (useRegex) {
          const re = safeRegex(query);
          if (!re) return 0;
          const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
          newSource = this.source.replace(g, () => {
            count++;
            return replacement;
          });
        } else {
          const parts = this.source.split(query);
          count = parts.length - 1;
          newSource = parts.join(replacement);
        }
        if (!count) return 0;
        const el = this.activeEl();
        const caret = el ? this._caretLineCol(el) : null;
        this._applySource(newSource, caret, el ? this.activeIndex : -1);
        return count;
      }

      setHighlight(matches) {
        if (typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight === 'undefined') return;
        try {
          CSS.highlights.delete('plainmark-find');
          if (!matches || !matches.length) return;
          const ranges = [];
          for (const m of matches.slice(0, 200)) {
            const el = this.root.children[m.blockIdx];
            if (!el) continue;
            let off = 0;
            const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            let n;
            while ((n = walker.nextNode())) {
              const len = n.textContent.length;
              if (off + len > m.start) {
                const s = Math.max(0, m.start - off);
                const e = Math.min(len, m.end - off);
                if (e > s) {
                  const r = document.createRange();
                  r.setStart(n, s);
                  r.setEnd(n, e);
                  ranges.push(r);
                }
              }
              off += len;
              if (off >= m.end) break;
            }
          }
          if (ranges.length) CSS.highlights.set('plainmark-find', new Highlight(...ranges));
        } catch (e) {
          // Highlight API unavailable; skip in-place highlighting.
        }
      }

      /* ---------------------------- export ------------------------------ */

      exportHtml() {
        const holder = document.createElement('div');
        // Exported documents are static: keep math and diagrams as source there.
        this.exporting = true;
        try {
          this.blocks.forEach((block) => holder.appendChild(renderBlockEl(block, this)));
        } finally {
          this.exporting = false;
        }
        const title = this.fileName.replace(/\.(md|markdown|txt)$/i, '') || 'Document';
        return '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n' +
          '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
          '<title>' + escapeHtmlText(title) + '</title>\n<style>\n' + EXPORT_CSS + '\n</style>\n' +
          '</head>\n<body>\n<article class="plainmark-export">\n' + holder.innerHTML + '\n</article>\n</body>\n</html>';
      }

      /* --------------------------- internals ---------------------------- */

      _afterActivate() {
        if (!this.typewriter) return;
        const el = this.activeEl();
        if (!el) return;
        const root = this.root;
        const r = el.getBoundingClientRect();
        const rr = root.getBoundingClientRect();
        const delta = (r.top + r.height / 2) - (rr.top + rr.height / 2);
        if (Math.abs(delta) > 4) {
          root.scrollTo({ top: root.scrollTop + delta, behavior: 'smooth' });
        }
      }

      _emit() {
        if (this.cb.onStats) {
          const text = this.source;
          const words = (text.match(/\S+/g) || []).length;
          const chars = text.length;
          const lines = text.split('\n').length;
          const read = Math.max(1, Math.ceil(words / 200));
          this.cb.onStats({ words, chars, lines, read });
        }
        if (this.cb.onOutline) {
          const outline = [];
          this.blocks.forEach((b, idx) => {
            if (b.kind === 'heading') {
              outline.push({ level: b.level, text: b.text.replace(/^ {0,3}#{1,6}\s+/, ''), idx });
            }
          });
          this.cb.onOutline(outline);
        }
      }

      _saveSoon() {
        clearTimeout(this._saveTimer);
        this._saveTimer = setTimeout(() => this._save(), 800);
      }

      _save() {
        try {
          localStorage.setItem(STORAGE_PREFIX + this.fileName, this.source);
          localStorage.setItem(LAST_KEY, JSON.stringify({ name: this.fileName, source: this.source }));
        } catch (e) {
          // Storage unavailable or full; editing continues in memory.
        }
      }
    }

    function safeRegex(source) {
      try {
        return new RegExp(source, 'g');
      } catch (e) {
        return null;
      }
    }

    function escapeHtmlText(s) {
      return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function welcomeDoc() {
      const lines = [
        '# Welcome to Plainmark',
        '',
        'This is a **single in-place** Markdown editor: formatting appears as you type, and Markdown syntax is only shown on the block your caret is in. Click anywhere to edit that block; click away to see it rendered.',
        '',
        '## What works today',
        '',
        '- Continuous rendering of headings, lists, quotes, tables, and code',
        '- Task lists:',
        '  - [x] Try clicking this checkbox',
        '  - [ ] Type a new `- item` line and press Enter',
        '- `inline code`, ~~strikethrough~~, [links](https://example.com), and footnotes[^1]',
        '- Inline math like $E = mc^2$, plus block math:',
        '',
        '$$',
        '\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}',
        '$$',
        '',
        '> [!NOTE]',
        '> Callouts render from `> [!NOTE]` blockquotes.',
        '',
        '| Feature | Status |',
        '| --- | --- |',
        '| In-place editing | Done |',
        '| Export (Markdown, HTML, PDF) | Done |',
        '',
        '```js',
        'function hello() {',
        '  return "code blocks stay editable in place";',
        '}',
        '```',
        '',
        '---',
        '',
        'Front matter is parsed and preserved:',
        '',
        '[^1]: Footnotes render as superscript references.',
        '',
        'Use the toolbar above plus Focus Mode and Typewriter Mode for a distraction-free pass. Your document auto-saves locally; use **Save** or **Export** to take it with you.',
      ];
      return lines.join('\n');
    }

    /* =============================== CSS ================================= */

    const CSS_TEXT = [
      '.plainmark-page { display: flex; flex-direction: column; height: 100%; min-height: 0; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); }',
      '.plainmark-topbar { display: flex; align-items: center; gap: 8px; padding: 6px 10px; border-bottom: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); flex-wrap: wrap; }',
      '.plainmark-docname { background: transparent; border: 1px solid transparent; border-radius: 6px; color: inherit; font: inherit; font-size: 13px; padding: 4px 8px; min-width: 110px; max-width: 220px; }',
      '.plainmark-docname:hover, .plainmark-docname:focus { border-color: var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); outline: none; }',
      '.plainmark-toolbar { display: flex; align-items: center; gap: 2px; flex-wrap: wrap; }',
      '.plainmark-tb-btn { appearance: none; border: none; background: transparent; color: inherit; border-radius: 6px; min-width: 28px; height: 28px; padding: 0 7px; cursor: pointer; font-size: 12px; line-height: 1; }',
      '.plainmark-tb-btn:hover { background: var(--dsw-alias-bg-layer-2); }',
      '.plainmark-tb-btn[aria-pressed="true"] { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-brand-primary); }',
      '.plainmark-tb-sep { width: 1px; height: 18px; background: var(--dsw-alias-border-l1); margin: 0 4px; flex-shrink: 0; }',
      '.plainmark-topbar-right { display: flex; align-items: center; gap: 2px; margin-left: auto; flex-wrap: wrap; }',
      '.plainmark-findbar { display: flex; gap: 6px; align-items: center; padding: 6px 10px; border-bottom: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); flex-wrap: wrap; }',
      '.plainmark-findbar input { background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l1); color: inherit; border-radius: 6px; padding: 4px 8px; font: inherit; font-size: 13px; }',
      '.plainmark-findbar label { font-size: 12px; color: var(--dsw-alias-label-secondary); display: flex; gap: 4px; align-items: center; }',
      '.plainmark-find-count { font-size: 12px; color: var(--dsw-alias-label-secondary); min-width: 72px; }',
      '.plainmark-body { display: flex; flex: 1; min-height: 0; }',
      '.plainmark-outline { width: 220px; border-right: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); overflow: auto; padding: 8px; flex-shrink: 0; }',
      '.plainmark-outline-title { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--dsw-alias-label-secondary); padding: 4px 6px; }',
      '.plainmark-outline-item { display: block; width: 100%; text-align: left; background: none; border: none; color: inherit; cursor: pointer; padding: 3px 6px; border-radius: 6px; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
      '.plainmark-outline-item:hover { background: var(--dsw-alias-bg-layer-2); }',
      '.plainmark-outline-empty { font-size: 12px; color: var(--dsw-alias-label-secondary); padding: 4px 6px; }',
      '.plainmark-scroll { flex: 1; overflow: auto; position: relative; font-size: 15px; line-height: 1.7; }',
      '.plainmark-scroll > .plainmark-block { max-width: 52rem; margin-left: auto; margin-right: auto; padding: 0 24px; box-sizing: border-box; }',
      '.plainmark-scroll h1.plainmark-heading { font-size: 1.9em; font-weight: 650; line-height: 1.3; margin-top: 1.1em; margin-bottom: 0.4em; }',
      '.plainmark-scroll h2.plainmark-heading { font-size: 1.5em; font-weight: 650; line-height: 1.3; margin-top: 1.2em; margin-bottom: 0.4em; }',
      '.plainmark-scroll h3.plainmark-heading { font-size: 1.25em; font-weight: 650; line-height: 1.3; margin-top: 1.2em; margin-bottom: 0.4em; }',
      '.plainmark-scroll h4.plainmark-heading, .plainmark-scroll h5.plainmark-heading, .plainmark-scroll h6.plainmark-heading { font-weight: 650; margin-top: 1.2em; margin-bottom: 0.4em; }',
      '.plainmark-scroll p.plainmark-paragraph { margin: 0.6em auto; }',
      '.plainmark-raw { white-space: pre-wrap; overflow-wrap: break-word; outline: none; border-radius: 6px; }',
      '.plainmark-focusmode .plainmark-block:not(.plainmark-raw) { opacity: 0.35; }',
      '.plainmark-scroll blockquote.plainmark-blockquote { border-left: 3px solid var(--dsw-alias-border-l2); margin: 0.8em auto; padding: 0.2em 0 0.2em 1em; color: var(--dsw-alias-label-secondary); }',
      '.plainmark-callout { border: 1px solid var(--dsw-alias-border-l1); border-left: 3px solid var(--dsw-alias-brand-primary); border-radius: 8px; padding: 10px 14px; margin: 0.8em auto; background: var(--dsw-alias-bg-layer-1); }',
      '.plainmark-callout-title { font-weight: 600; margin-bottom: 4px; }',
      '.plainmark-callout-tip { border-left-color: var(--dsw-alias-state-success-primary); }',
      '.plainmark-callout-warning, .plainmark-callout-important { border-left-color: var(--dsw-alias-state-warn-primary); }',
      '.plainmark-callout-danger, .plainmark-callout-caution { border-left-color: var(--dsw-alias-state-error-primary); }',
      '.plainmark-ul, .plainmark-ol { padding-left: 1.6em; margin: 0.5em 0; }',
      '.plainmark-li { margin: 0.15em 0; }',
      '.plainmark-task-checkbox { accent-color: var(--dsw-alias-brand-primary); margin-right: 6px; cursor: pointer; }',
      '.plainmark-scroll pre.plainmark-codeblock { background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; padding: 12px 14px; overflow: auto; margin: 0.8em auto; }',
      '.plainmark-codeblock code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; white-space: pre; }',
      '.plainmark-code { background: var(--dsw-alias-bg-layer-2); border-radius: 4px; padding: 1px 5px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.9em; }',
      '.plainmark-scroll table.plainmark-table { border-collapse: collapse; margin: 0.8em auto; max-width: 100%; }',
      '.plainmark-table th, .plainmark-table td { border: 1px solid var(--dsw-alias-border-l1); padding: 6px 12px; }',
      '.plainmark-table th { background: var(--dsw-alias-bg-layer-2); font-weight: 600; }',
      '.plainmark-hr { border: none; border-top: 1px solid var(--dsw-alias-border-l1); margin: 1.5em auto; }',
      '.plainmark-math { font-style: italic; background: var(--dsw-alias-bg-layer-2); border-radius: 4px; padding: 1px 6px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.92em; }',
      '.plainmark-mathblock { text-align: center; font-size: 1.15em; margin: 1em auto; font-style: italic; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; white-space: pre-wrap; }',
      '.plainmark-mathblock-rendered { font-style: normal; font-family: inherit; white-space: normal; }',
      '.plainmark-mathblock-rendered .katex-display { margin: 0.35em 0; }',
      '.plainmark-math-rendered { font-style: normal; background: none; padding: 0; font-family: inherit; font-size: 1em; }',
      '.plainmark-diagram { margin: 0.8em auto; }',
      '.plainmark-diagram-svg { overflow-x: auto; }',
      '.plainmark-diagram-svg:empty { display: none; }',
      '.plainmark-diagram-svg svg { max-width: 100%; height: auto; display: block; margin: 0 auto; }',
      '.plainmark-diagram-error { color: var(--dsw-alias-state-error-primary); font-size: 0.85em; margin-top: 4px; overflow-wrap: break-word; }',
      '.plainmark-render-error { outline: 1px dashed var(--dsw-alias-state-error-primary); outline-offset: -2px; }',
      '.plainmark-wikilink { color: var(--dsw-alias-brand-primary); border-bottom: 1px dashed var(--dsw-alias-brand-primary); }',
      '.plainmark-fnref { color: var(--dsw-alias-brand-primary); font-size: 0.75em; vertical-align: super; }',
      '.plainmark-footnote { color: var(--dsw-alias-label-secondary); font-size: 0.92em; }',
      '.plainmark-frontmatter { border: 1px dashed var(--dsw-alias-border-l2); border-radius: 8px; padding: 8px 14px; margin: 0.8em auto; background: var(--dsw-alias-bg-layer-1); }',
      '.plainmark-frontmatter-title { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--dsw-alias-label-secondary); margin-bottom: 4px; }',
      '.plainmark-frontmatter-list { margin: 0; display: grid; grid-template-columns: auto 1fr; gap: 2px 12px; font-size: 13px; }',
      '.plainmark-frontmatter-list dt { color: var(--dsw-alias-label-secondary); }',
      '.plainmark-frontmatter-list dd { margin: 0; }',
      '.plainmark-image { max-width: 100%; }',
      '.plainmark-link { color: var(--dsw-alias-brand-primary); text-decoration: none; }',
      '.plainmark-link:hover { text-decoration: underline; }',
      '.plainmark-status { display: flex; gap: 16px; padding: 4px 12px; border-top: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); font-size: 12px; color: var(--dsw-alias-label-secondary); flex-wrap: wrap; }',
      '.plainmark-print-frame { position: fixed; width: 0; height: 0; border: 0; visibility: hidden; }',
      '.plainmark-modal-overlay { position: fixed; inset: 0; z-index: 50; display: flex; align-items: center; justify-content: center; background: color-mix(in srgb, var(--dsw-alias-bg-overlay) 60%, transparent); }',
      '.plainmark-dlg { display: flex; flex-direction: column; width: min(680px, 100%); height: min(500px, calc(100dvh - 32px)); padding: 0; background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-lg, 12px); box-shadow: 0 16px 48px rgba(0, 0, 0, 0.4); overflow: hidden; }',
      '.plainmark-dlg-header { display: flex; flex-direction: column; flex: none; gap: 8px; padding: 16px 14px 8px 24px; border-bottom: 0.5px solid var(--dsw-alias-border-l3, var(--dsw-alias-border-l1)); }',
      '.plainmark-dlg-title { display: flex; align-items: flex-end; min-height: 28px; margin: 0; color: var(--dsw-alias-label-primary); font-size: 16px; font-weight: 510; line-height: 24px; }',
      '.plainmark-crumb-bar { display: flex; align-items: center; gap: 4px; box-sizing: border-box; min-height: 24px; margin-left: -9px; padding: 0 8px; border: 1px solid transparent; border-radius: var(--dsw-radius-sm, 6px); }',
      '.plainmark-crumb-bar:focus-within { border-color: var(--dsw-alias-border-l2); }',
      '.plainmark-crumb-trail { display: flex; align-items: center; gap: 4px; flex: 0 1 auto; min-width: 0; overflow-x: auto; scrollbar-width: none; }',
      '.plainmark-crumb-seat { display: inline-flex; align-items: center; gap: 4px; flex: none; min-width: 0; }',
      '.plainmark-crumb { max-width: 160px; padding: 0; border: none; background: none; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); cursor: pointer; font-size: 13px; font-weight: 500; line-height: 20px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
      '.plainmark-crumb:hover { color: var(--dsw-alias-label-primary); }',
      '.plainmark-crumb-chevron { flex: none; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); }',
      '.plainmark-crumb-edit { display: flex; align-items: center; justify-content: flex-end; flex: 1 0 34px; min-width: 34px; height: 22px; padding: 0; border: none; background: none; cursor: text; }',
      '.plainmark-crumb-edit-glyph { color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); }',
      '.plainmark-crumb-edit:hover .plainmark-crumb-edit-glyph { color: var(--dsw-alias-label-primary); }',
      '.plainmark-path-input { box-sizing: border-box; flex: 1 1 0; min-width: 0; height: 22px; padding: 0; border: none; outline: none; background: none; color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 20px; }',
      '.plainmark-path-input::placeholder { color: var(--dsw-alias-label-caption, var(--dsw-alias-label-secondary)); }',
      '.plainmark-dlg-content { position: relative; display: flex; flex-direction: column; flex: 1 1 0; min-height: 0; padding: 16px 16px 16px 24px; }',
      '.plainmark-miller { display: flex; align-items: stretch; flex: 1 1 0; min-height: 0; gap: 12px; overflow-x: auto; scrollbar-width: none; }',
      '.plainmark-column { display: flex; flex-direction: column; flex: 1 1 0; gap: 2px; min-width: 220px; padding-right: 8px; overflow-y: auto; }',
      '.plainmark-divider { flex: none; width: 0.5px; background: var(--dsw-alias-border-l3, var(--dsw-alias-border-l1)); }',
      '.plainmark-row-seat { display: flex; flex: none; }',
      '.plainmark-row { display: flex; align-items: center; gap: 4px; flex: none; width: 100%; height: 28px; padding: 4px; border: none; border-radius: var(--dsw-radius-sm, 6px); background: none; text-align: left; cursor: pointer; }',
      '.plainmark-row:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: -2px; }',
      '.plainmark-row:hover { background: var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-2)); }',
      '.plainmark-row-selected { background: var(--dsw-alias-interactive-bg-active, var(--dsw-alias-bg-layer-2)); }',
      '.plainmark-row-icon { flex: none; color: var(--dsw-alias-label-secondary); }',
      '.plainmark-row-icon-selected { color: var(--dsw-alias-button-info-fill, var(--dsw-alias-brand-primary)); }',
      '.plainmark-row-name { flex: 1 1 0; min-width: 0; color: var(--dsw-alias-label-primary); font-size: 13px; font-weight: 500; line-height: 20px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
      '.plainmark-row-chevron { flex: none; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); }',
      '.plainmark-dlg-note { padding: 4px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }',
      '.plainmark-dlg-error { padding: 4px 120px 4px 4px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-state-error-primary); }',
      '.plainmark-loading-float { position: absolute; bottom: 8px; right: 16px; padding: 2px 8px; background: var(--dsw-alias-bg-layer-2); border-radius: 6px; font-size: 12px; color: var(--dsw-alias-label-secondary); }',
      '.plainmark-dlg-footer { display: flex; flex-wrap: wrap; align-items: center; flex: none; gap: 8px; padding: 16px 24px; border-top: 0.5px solid var(--dsw-alias-border-l3, var(--dsw-alias-border-l1)); }',
      '.plainmark-footer-toggle { display: inline-flex; align-items: center; gap: 4px; padding: 0; border: none; background: none; color: var(--dsw-alias-label-secondary); cursor: pointer; font-size: 13px; font-weight: 500; line-height: 20px; white-space: nowrap; }',
      '.plainmark-footer-toggle:hover { color: var(--dsw-alias-label-primary); }',
      '.plainmark-footer-toggle-active { color: var(--dsw-alias-label-primary); }',
      '.plainmark-footer-gap { flex: 1 1 0; }',
      '.plainmark-dlg-action { min-width: 72px; height: 30px; padding: 0 12px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); font-size: 13px; cursor: pointer; }',
      '.plainmark-dlg-action:hover { background: var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-2)); }',
      '.plainmark-dlg-action:disabled { opacity: 0.5; cursor: default; }',
      '.plainmark-dlg-action-primary { border-color: transparent; background: var(--dsw-alias-brand-primary); color: #fff; }',
      '.plainmark-dlg-action-primary:hover { background: var(--dsw-alias-brand-primary); filter: brightness(1.08); }',
      '.plainmark-status-file { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 40%; }',
      '.plainmark-status-save { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 40%; }',
      '.plainmark-status-ok { color: var(--dsw-alias-state-success-primary, var(--dsw-alias-label-secondary)); }',
      '.plainmark-status-err { color: var(--dsw-alias-state-error-primary); }',
      '.plainmark-savedlg { display: flex; flex-direction: column; gap: 12px; width: min(520px, 100%); padding: 20px 24px; background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-lg, 12px); box-shadow: 0 16px 48px rgba(0, 0, 0, 0.4); }',
      '.plainmark-savedlg-title { color: var(--dsw-alias-label-primary); font-size: 15px; font-weight: 510; line-height: 22px; }',
      '.plainmark-savedlg-hint { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }',
      '.plainmark-savedlg-input { box-sizing: border-box; width: 100%; height: 32px; padding: 0 10px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); font-size: 13px; }',
      '.plainmark-savedlg-input:disabled { opacity: 0.6; }',
      '.plainmark-savedlg-actions { display: flex; justify-content: flex-end; gap: 8px; }',
      '.plainmark-help-dlg { height: min(600px, calc(100dvh - 32px)); }',
      '.plainmark-help-content { overflow-y: auto; }',
      '.plainmark-help-section { margin: 0 0 20px; }',
      '.plainmark-help-heading { margin: 0 0 6px; color: var(--dsw-alias-label-primary); font-size: 14px; font-weight: 600; line-height: 20px; }',
      '.plainmark-help-note { margin: 0 0 8px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }',
      '.plainmark-help-item { margin: 0 0 10px; }',
      '.plainmark-help-desc { margin: 0 0 4px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }',
      '.plainmark-help-code { margin: 0; padding: 8px 10px; overflow-x: auto; background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l3, var(--dsw-alias-border-l1)); border-radius: 8px; color: var(--dsw-alias-label-primary); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; line-height: 1.55; white-space: pre; }',
      '::highlight(plainmark-find) { background-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 35%, transparent); }',
    ].join('\n');

    const EXPORT_CSS = [
      ':root { color-scheme: light; }',
      'body { margin: 0; background: #ffffff; color: #1a1a1a; font: 16px/1.7 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; }',
      '.plainmark-export { max-width: 46rem; margin: 0 auto; padding: 3rem 1.5rem 4rem; }',
      'h1, h2, h3, h4, h5, h6 { line-height: 1.3; margin: 1.6em 0 0.6em; font-weight: 650; }',
      'h1 { font-size: 2em; } h2 { font-size: 1.5em; } h3 { font-size: 1.25em; }',
      'p { margin: 0.8em 0; }',
      'a { color: #1663c7; }',
      'code { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 0.9em; background: #f2f2f2; border-radius: 4px; padding: 1px 5px; }',
      'pre { background: #f6f8fa; border: 1px solid #e3e3e3; border-radius: 8px; padding: 12px 14px; overflow: auto; }',
      'pre code { background: none; padding: 0; }',
      'blockquote { border-left: 3px solid #d0d7de; margin: 0.8em 0; padding: 0.2em 0 0.2em 1em; color: #57606a; }',
      'table { border-collapse: collapse; margin: 0.8em 0; }',
      'th, td { border: 1px solid #d0d7de; padding: 6px 12px; }',
      'th { background: #f6f8fa; }',
      'hr { border: none; border-top: 1px solid #d0d7de; margin: 1.5em 0; }',
      'img { max-width: 100%; }',
      '.plainmark-ul, .plainmark-ol { padding-left: 1.6em; margin: 0.5em 0; }',
      '.plainmark-callout { border: 1px solid #d0d7de; border-left: 3px solid #0969da; border-radius: 8px; padding: 10px 14px; margin: 0.8em 0; }',
      '.plainmark-callout-tip { border-left-color: #1a7f37; }',
      '.plainmark-callout-warning, .plainmark-callout-important { border-left-color: #9a6700; }',
      '.plainmark-callout-danger, .plainmark-callout-caution { border-left-color: #cf222e; }',
      '.plainmark-callout-title { font-weight: 600; margin-bottom: 4px; }',
      '.plainmark-math { font-style: italic; }',
      '.plainmark-mathblock { text-align: center; font-size: 1.15em; margin: 1em 0; font-style: italic; white-space: pre-wrap; }',
      '.plainmark-wikilink { color: #1663c7; }',
      '.plainmark-fnref { color: #1663c7; font-size: 0.75em; }',
      '.plainmark-footnote { color: #57606a; font-size: 0.9em; }',
      '.plainmark-frontmatter { display: none; }',
      '.plainmark-task-checkbox { margin-right: 6px; }',
      '@media print { .plainmark-export { padding: 0; } body { background: #ffffff; } }',
    ].join('\n');

    /* ============================ React UI =============================== */

    function PlainmarkFolderIcon({ size, className }) {
      return h('svg', { viewBox: '0 0 16 16', width: size || 16, height: size || 16, 'aria-hidden': true, className },
        h('path', {
          d: 'M1.8 4.3c0-.9.7-1.6 1.6-1.6h2.9c.5 0 1 .2 1.3.6l.9 1.2h5.7c.9 0 1.6.7 1.6 1.6v5.5c0 .9-.7 1.6-1.6 1.6H3.4c-.9 0-1.6-.7-1.6-1.6V4.3z',
          fill: 'currentColor',
        }));
    }

    function PlainmarkFolderOpenIcon({ size, className }) {
      return h('svg', { viewBox: '0 0 16 16', width: size || 16, height: size || 16, 'aria-hidden': true, className },
        h('path', { d: 'M1.8 4.3c0-.9.7-1.6 1.6-1.6h2.9c.5 0 1 .2 1.3.6l.9 1.2h5.7c.9 0 1.6.7 1.6 1.6v1.3H1.8V4.3z', fill: 'currentColor' }),
        h('path', { d: 'M1.8 7h14l-1.5 5.3c-.2.7-.8 1.2-1.5 1.2H3.3c-.8 0-1.5-.7-1.5-1.5V7z', fill: 'currentColor', opacity: 0.7 }));
    }

    function PlainmarkFileIcon({ size, className }) {
      return h('svg', { viewBox: '0 0 16 16', width: size || 16, height: size || 16, 'aria-hidden': true, className },
        h('path', {
          d: 'M4.1 1.5h4.7l3.6 3.6v8.3c0 .8-.7 1.5-1.5 1.5H4.1c-.8 0-1.5-.7-1.5-1.5V3c0-.8.7-1.5 1.5-1.5z',
          fill: 'currentColor',
        }),
        h('path', {
          d: 'M8.9 1.7v3.4h3.4',
          fill: 'none',
          stroke: 'var(--dsw-alias-bg-layer-1, #fff)',
          strokeWidth: 1.1,
        }));
    }

    function PlainmarkChevronIcon({ size, className }) {
      return h('svg', { viewBox: '0 0 16 16', width: size || 12, height: size || 12, 'aria-hidden': true, className },
        h('path', { d: 'M6 3.6 10.4 8 6 12.4', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' }));
    }

    function PlainmarkCheckIcon({ size, className }) {
      return h('svg', { viewBox: '0 0 16 16', width: size || 14, height: size || 14, 'aria-hidden': true, className },
        h('path', { d: 'M3.2 8.4 6.4 11.6 12.8 4.8', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }));
    }

    function PlainmarkEditIcon({ size, className }) {
      return h('svg', { viewBox: '0 0 16 16', width: size || 14, height: size || 14, 'aria-hidden': true, className },
        h('path', { d: 'm11.3 2.3 2.4 2.4-8.2 8.2-3.1.7.7-3.1 8.2-8.2z', fill: 'currentColor' }));
    }

    function PlainmarkIcon({ size }) {
      const edge = size || 20;
      return h('svg', {
        viewBox: '0 0 64 64', width: edge, height: edge, 'aria-hidden': true,
        style: { display: 'block' },
      },
        h('rect', { x: 4, y: 4, width: 56, height: 56, rx: 12, fill: '#247bbf' }),
        h('path', {
          d: 'M13 45V21h6.2l7.3 12.6L33.8 21H40v24h-6.4V32.4l-6.8 11.4h-2.6l-6.8-11.4V45H13z',
          fill: '#ffffff',
        }),
        h('path', { d: 'M45.5 21v13.2h-4.8L48 44l7.3-9.8h-4.8V21h-5z', fill: '#ffffff' }),
      );
    }

    /**
     * Markdown syntax reference shown by the Help dialog. Snippets are
     * universal source text; section titles, item descriptions, and notes
     * resolve through dictionary keys at render time.
     */
    const HELP_SECTIONS = [
      {
        id: 'text',
        titleKey: 'helpSecText',
        items: [
          { descKey: 'helpHeadings', code: ['# Heading 1', '## Heading 2', '### Heading 3'].join('\n') },
          { descKey: 'helpEmphasis', code: '**bold**  *italic*  ~~strikethrough~~  `inline code`' },
          { descKey: 'helpQuote', code: ['> A quote', '', '> [!NOTE]', '> Callouts start with `> [!TAG]`.', '', '---'].join('\n') },
        ],
      },
      {
        id: 'lists',
        titleKey: 'helpSecLists',
        items: [
          { descKey: 'helpBullet', code: ['- First', '- Second', '  - Nested item'].join('\n') },
          { descKey: 'helpNumbered', code: ['1. First', '2. Second', '10. Tenth'].join('\n') },
          { descKey: 'helpTask', code: ['- [x] Done', '- [ ] Not yet'].join('\n') },
        ],
      },
      {
        id: 'links',
        titleKey: 'helpSecLinks',
        items: [
          { descKey: 'helpLink', code: ['[DeepSeek](https://example.com)', '<https://example.com>'].join('\n') },
          { descKey: 'helpImage', code: '![Alt text](./picture.png)' },
          { descKey: 'helpWikiFoot', code: ['See [[Other page|here]] and notes[^1].', '', '[^1]: The footnote text.'].join('\n') },
        ],
      },
      {
        id: 'tables',
        titleKey: 'helpSecTables',
        items: [
          { descKey: 'helpTable', code: ['| Left | Center | Right |', '|:-----|:------:|------:|', '| a    | b      |     c |'].join('\n') },
        ],
      },
      {
        id: 'code',
        titleKey: 'helpSecCode',
        items: [
          { descKey: 'helpFence', code: ['```js', 'const greeting = "hi";', '```'].join('\n') },
        ],
      },
      {
        id: 'math',
        titleKey: 'helpSecMath',
        noteKey: 'helpMathNote',
        items: [
          { descKey: 'helpMathInline', code: 'The identity $e^{i\\pi} + 1 = 0$ holds.' },
          { descKey: 'helpMathBlock', code: ['$$', '\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}', '$$'].join('\n') },
          { descKey: 'helpMathMatrix', code: ['$$', '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}', '\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}', '$$'].join('\n') },
        ],
      },
      {
        id: 'diagrams',
        titleKey: 'helpSecDiagrams',
        noteKey: 'helpDiagramNote',
        items: [
          { descKey: 'helpFlowchart', code: ['```mermaid', 'flowchart TD', '  A[Start] --> B{Decision}', '  B -->|Yes| C[Done]', '  B -->|No| A', '```'].join('\n') },
          { descKey: 'helpSequence', code: ['```mermaid', 'sequenceDiagram', '  Alice->>Bob: Hello', '  Bob-->>Alice: Hi!', '```'].join('\n') },
        ],
      },
    ];

    function PlainmarkPage(props) {
      const t = typeof props.t === 'function' ? props.t : (k) => k;
      const files = props.files || { available: false };
      const save = props.save || null;
      const useSessions = props.useSessions;
      const containerRef = React.useRef(null);
      const printRef = React.useRef(null);
      const fileRef = React.useRef(null);
      const findInputRef = React.useRef(null);
      const editorRef = React.useRef(null);
      const [stats, setStats] = React.useState({ words: 0, chars: 0, lines: 0, read: 1 });
      const [outline, setOutline] = React.useState([]);
      const [docName, setDocName] = React.useState('untitled.md');
      const [focusMode, setFocusMode] = React.useState(false);
      const [typewriter, setTypewriter] = React.useState(false);
      const [showOutline, setShowOutline] = React.useState(true);
      const [findOpen, setFindOpen] = React.useState(false);
      const [findQuery, setFindQuery] = React.useState('');
      const [findReplace, setFindReplace] = React.useState('');
      const [findRegex, setFindRegex] = React.useState(false);
      const [findCount, setFindCount] = React.useState(0);
      const [findIndex, setFindIndex] = React.useState(0);
      const findMatchesRef = React.useRef([]);

      const sessionId = useSessions
        ? useSessions((s) => {
            const byId = s.byId || {};
            const ids = Object.keys(byId);
            const retained = ids.find((id) => ((byId[id].retainedBy && byId[id].retainedBy.mainView) || 0) > 0);
            return retained || ids[0] || null;
          })
        : null;
      const sessionCwd = useSessions && sessionId
        ? useSessions((s) => (s.byId[sessionId] && s.byId[sessionId].cwd) || '')
        : '';

      const [containerPath, setContainerPath] = React.useState(null);
      const [saveBusy, setSaveBusy] = React.useState(false);
      const [saveAsOpen, setSaveAsOpen] = React.useState(false);
      const [saveAsPath, setSaveAsPath] = React.useState('');
      const [saveMsg, setSaveMsg] = React.useState(null);
      const saveMsgTimerRef = React.useRef(0);
      const [helpOpen, setHelpOpen] = React.useState(false);
      const [harnessOpen, setHarnessOpen] = React.useState(false);
      const [hParent, setHParent] = React.useState(null);
      const [hChild, setHChild] = React.useState(null);
      const [hSel, setHSel] = React.useState(null);
      const [hPathEditing, setHPathEditing] = React.useState(false);
      const [hLoading, setHLoading] = React.useState(false);
      const [hError, setHError] = React.useState(null);
      const [hShowHidden, setHShowHidden] = React.useState(false);
      const [hShowAllFiles, setHShowAllFiles] = React.useState(false);
      const [hManualPath, setHManualPath] = React.useState('');
      const hAbortRef = React.useRef(null);
      const hReqRef = React.useRef(0);

      React.useEffect(() => {
        const root = containerRef.current;
        if (!root) return undefined;
        const ed = new Editor(root, { onStats: setStats, onOutline: setOutline });
        ed.setT(t);
        ed.load();
        editorRef.current = ed;
        return () => {
          ed.dispose();
          editorRef.current = null;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);

      React.useEffect(() => {
        const ed = editorRef.current;
        if (ed) ed.setT(t);
      }, [t]);

      React.useEffect(() => {
        const ed = editorRef.current;
        if (ed) ed.setFocusMode(focusMode);
      }, [focusMode]);

      React.useEffect(() => {
        const ed = editorRef.current;
        if (ed) ed.setTypewriter(typewriter);
      }, [typewriter]);

      const recomputeFind = React.useCallback((query, regex) => {
        const ed = editorRef.current;
        if (!ed) return;
        const matches = ed.findMatches(query, regex);
        findMatchesRef.current = matches;
        setFindCount(matches.length);
        setFindIndex(matches.length ? 1 : 0);
        ed.setHighlight(matches);
      }, []);

      const harnessErrText = (e) => {
        if (!e) return t('browseError');
        const msg = e.message || e.code;
        if (msg === 'plainmark/too-large') return t('tooLarge');
        if (msg === 'plainmark/no-session') return t('harnessNoSession');
        return msg ? String(msg) : t('browseError');
      };

      const fetchHarnessLevel = React.useCallback(async (path, signal) => {
        const dirRes = await files.listDirs(path, signal);
        let wsFiles = null;
        if (sessionId) {
          try {
            const ws = await files.listWorkspaceFiles(sessionId, dirRes.path, signal);
            const base = dirRes.path && dirRes.path.endsWith('/') ? dirRes.path : dirRes.path + '/';
            wsFiles = (ws.entries || [])
              .filter((e) => e.type === 'file')
              .map((e) => ({ name: e.name, path: base + e.name, hidden: e.name.startsWith('.') }));
          } catch (e2) {
            if (e2 && e2.name === 'AbortError') throw e2;
            wsFiles = null;
          }
        }
        return {
          path: dirRes.path || '',
          crumbs: dirRes.crumbs || [],
          home: dirRes.home || '',
          dirs: dirRes.entries || [],
          files: wsFiles,
          truncated: !!dirRes.truncated,
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [files, sessionId]);

      const beginHarnessReq = () => {
        const req = ++hReqRef.current;
        if (hAbortRef.current) hAbortRef.current.abort();
        const ac = new AbortController();
        hAbortRef.current = ac;
        setHLoading(true);
        return { req, signal: ac.signal };
      };

      const navigateHarness = React.useCallback(async (path) => {
        if (!files.available) {
          setHError(t('harnessUnavailable'));
          return;
        }
        const { req, signal } = beginHarnessReq();
        setHError(null);
        setHSel(null);
        setHChild(null);
        setHPathEditing(false);
        try {
          const lvl = await fetchHarnessLevel(path, signal);
          if (hReqRef.current !== req) return;
          // Like the host browser, land two panes deep when the target is
          // nested: the parent level with the target selected, target as child.
          if (lvl.crumbs.length >= 2) {
            const parentCrumb = lvl.crumbs[lvl.crumbs.length - 2];
            try {
              const parentLvl = await fetchHarnessLevel(parentCrumb.path, signal);
              if (hReqRef.current !== req) return;
              const match = (parentLvl.dirs || []).find((d) => d.path === lvl.path);
              if (match) {
                setHParent(parentLvl);
                setHSel({ col: 'parent', kind: 'dir', entry: match });
                setHChild(lvl);
                return;
              }
            } catch (e2) {
              if (e2 && e2.name === 'AbortError') return;
            }
          }
          if (hReqRef.current !== req) return;
          setHParent(lvl);
        } catch (e) {
          if ((e && e.name === 'AbortError') || hReqRef.current !== req) return;
          setHError(harnessErrText(e));
          setHParent(null);
        } finally {
          if (hReqRef.current === req) setHLoading(false);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [files, sessionId, fetchHarnessLevel]);

      const selectHarnessRow = React.useCallback(async (col, kind, entry) => {
        setHError(null);
        if (kind === 'file') {
          setHSel({ col, kind, entry });
          if (col === 'parent') setHChild(null);
          return;
        }
        if (col === 'child') {
          // Advance (host behavior): the child pane becomes the parent level and
          // the pick re-anchors inside it; its children load as the new child.
          setHParent(hChild);
          setHChild(null);
          setHSel({ col: 'parent', kind, entry });
        } else {
          setHSel({ col, kind, entry });
          setHChild(null);
        }
        if (!files.available) return;
        const { req, signal } = beginHarnessReq();
        try {
          const lvl = await fetchHarnessLevel(entry.path, signal);
          if (hReqRef.current !== req) return;
          setHChild(lvl);
        } catch (e) {
          if ((e && e.name === 'AbortError') || hReqRef.current !== req) return;
          setHError(harnessErrText(e));
          setHSel(null);
        } finally {
          if (hReqRef.current === req) setHLoading(false);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [files, hChild, fetchHarnessLevel]);

      const openHarnessSel = () => {
        if (!hSel) return;
        if (hSel.kind === 'file') openHarnessFile(hSel.entry.path);
        else navigateHarness(hSel.entry.path);
      };

      const submitHarnessPath = () => {
        const p = hManualPath.trim();
        if (!p) return;
        setHPathEditing(false);
        if (/\.(md|markdown|txt)$/i.test(p)) openHarnessFile(p);
        else navigateHarness(p);
      };

      const openHarnessFile = React.useCallback(async (path) => {
        const target = (path || '').trim();
        if (!target) return;
        if (!files.available) {
          setHError(t('harnessUnavailable'));
          return;
        }
        const req = ++hReqRef.current;
        setHLoading(true);
        setHError(null);
        if (hAbortRef.current) hAbortRef.current.abort();
        const ac = new AbortController();
        hAbortRef.current = ac;
        try {
          const text = await files.readText(sessionId, target, ac.signal);
          if (hReqRef.current !== req) return;
          const ed = editorRef.current;
          if (ed) {
            ed.setFileName(baseNameOf(target));
            ed.setSource(text);
          }
          setDocName(baseNameOf(target));
          setContainerPath(target);
          setHarnessOpen(false);
        } catch (e) {
          if ((e && e.name === 'AbortError') || hReqRef.current !== req) return;
          setHError(harnessErrText(e));
        } finally {
          if (hReqRef.current === req) setHLoading(false);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [files, sessionId]);

      const hDataRootRef = React.useRef(null);

      const openHarness = () => {
        setHarnessOpen(true);
        (async () => {
          // Default to the Harness data mount ~/data, resolved through the
          // picker's reported home; fall back to the session workspace, then home.
          let root = hDataRootRef.current || '';
          if (!root && files.available) {
            try {
              const homeRes = await files.listDirs('');
              const dataDir = (homeRes.entries || []).find((e) => e.name === 'data');
              root = dataDir ? dataDir.path : (homeRes.home || '');
              hDataRootRef.current = root;
            } catch (e) {
              if (!e || e.name !== 'AbortError') root = '';
            }
          }
          navigateHarness(root || sessionCwd || '');
        })();
      };

      const runCommand = (name) => {
        const ed = editorRef.current;
        if (!ed) return;
        // No block active yet (nothing clicked into): start from the first one.
        if (ed.activeIndex < 0 && ed.blocks.length) ed.activate(0, 0);
        ed.command(name);
      };

      const flashSaveMsg = (msg) => {
        setSaveMsg(msg);
        clearTimeout(saveMsgTimerRef.current);
        if (msg) saveMsgTimerRef.current = setTimeout(() => setSaveMsg(null), 6000);
      };

      /** Write the current document to an absolute container path via the host backend. */
      const saveToContainer = async (path) => {
        const ed = editorRef.current;
        if (!ed || saveBusy) return;
        const target = String(path || '').trim();
        if (!target.startsWith('/')) {
          flashSaveMsg({ kind: 'err', text: t('saveNeedAbs') });
          return;
        }
        if (!save || typeof save.save !== 'function') {
          flashSaveMsg({ kind: 'err', text: t('saveNoBackend') });
          return;
        }
        setSaveBusy(true);
        flashSaveMsg(null);
        try {
          const exec = await save.save(sessionId, target, ed.source);
          if (!exec) {
            const err = new Error();
            err.message = t('saveNoBackend');
            throw err;
          }
          const r = exec.result || {};
          if (r.kind !== 'success') {
            const err = new Error();
            err.message = r.text || t('saveFailed');
            throw err;
          }
          setContainerPath(target);
          const baseName = target.slice(target.lastIndexOf('/') + 1);
          if (baseName) {
            setDocName(baseName);
            ed.setFileName(baseName);
          }
          flashSaveMsg({ kind: 'ok', text: r.text || t('saved') });
        } catch (err) {
          flashSaveMsg({ kind: 'err', text: harnessErrText(err) });
        } finally {
          setSaveBusy(false);
        }
      };

      /** Save: in-place when the document came from the container, Save As otherwise. */
      const doSave = () => {
        const ed = editorRef.current;
        if (!ed || saveBusy) return;
        if (containerPath) {
          void saveToContainer(containerPath);
          return;
        }
        const name = ed.fileName || 'untitled.md';
        const base = sessionCwd ? sessionCwd.replace(/\/+$/, '') : '';
        setSaveAsPath(base ? base + '/' + name : '/' + name);
        setSaveAsOpen(true);
      };

      const submitSaveAs = () => {
        const p = saveAsPath.trim();
        setSaveAsOpen(false);
        void saveToContainer(p);
      };

      const onKeyDown = (e) => {
        const mod = e.ctrlKey || e.metaKey;
        if (mod && !e.altKey && e.key.toLowerCase() === 's') {
          e.preventDefault();
          e.stopPropagation();
          doSave();
          return;
        }
        if (mod && e.key.toLowerCase() === 'f') {
          e.preventDefault();
          e.stopPropagation();
          setFindOpen(true);
          setTimeout(() => {
            if (findInputRef.current) findInputRef.current.focus();
          }, 0);
        } else if (e.key === 'Escape' && findOpen) {
          setFindOpen(false);
          const ed = editorRef.current;
          if (ed) ed.setHighlight([]);
        }
      };

      const openFile = () => {
        if (fileRef.current) fileRef.current.click();
      };

      const onFileChosen = (e) => {
        const file = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          const ed = editorRef.current;
          if (!ed) return;
          ed.setFileName(file.name);
          setDocName(file.name);
          setContainerPath(null);
          ed.setSource(String(reader.result || ''));
        };
        reader.readAsText(file);
      };

      const download = (name, content, mime) => {
        const blob = new Blob([content], { type: mime + ';charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      };

      const saveMd = () => {
        const ed = editorRef.current;
        if (!ed) return;
        download(ed.fileName, ed.source, 'text/markdown');
      };

      const exportHtml = () => {
        const ed = editorRef.current;
        if (!ed) return;
        const name = ed.fileName.replace(/\.(md|markdown|txt)$/i, '') + '.html';
        download(name, ed.exportHtml(), 'text/html');
      };

      const printPdf = () => {
        const ed = editorRef.current;
        const frame = printRef.current;
        if (!ed || !frame) return;
        const doc = frame.contentDocument;
        if (!doc) return;
        doc.open();
        doc.write(ed.exportHtml());
        doc.close();
        const run = () => {
          try {
            frame.contentWindow.focus();
            frame.contentWindow.print();
          } catch (e) {
            // Printing unavailable in this context.
          }
        };
        if (doc.readyState === 'complete') setTimeout(run, 50);
        else frame.onload = run;
      };

      const btn = (key, label, opts) => {
        const o = opts || {};
        return h('button', {
          key,
          type: 'button',
          className: 'plainmark-tb-btn',
          title: o.title != null ? o.title : t(key),
          'aria-label': o.title != null ? o.title : t(key),
          'aria-pressed': o.pressed != null ? String(!!o.pressed) : undefined,
          // Keep editor focus: taking focus on mousedown would blur the active
          // block, which deactivates it before the click handler runs.
          onMouseDown: (e) => { if (e.button === 0) e.preventDefault(); },
          onClick: o.onClick,
          style: o.style,
        }, label);
      };

      const sep = (key) => h('span', { key, className: 'plainmark-tb-sep', 'aria-hidden': true });

      const toolbar = [
        sep('sep-h'),
        btn('h1', 'H1', { onClick: () => runCommand('h1') }),
        btn('h2', 'H2', { onClick: () => runCommand('h2') }),
        btn('h3', 'H3', { onClick: () => runCommand('h3') }),
        sep('sep-fmt'),
        btn('bold', 'B', { onClick: () => runCommand('bold'), style: { fontWeight: 700 } }),
        btn('italic', 'I', { onClick: () => runCommand('italic'), style: { fontStyle: 'italic' } }),
        btn('strike', 'S', { onClick: () => runCommand('strike'), style: { textDecoration: 'line-through' } }),
        btn('code', '</>', { onClick: () => runCommand('code') }),
        btn('link', 'Link', { onClick: () => runCommand('link') }),
        sep('sep-block'),
        btn('quote', '\u201D', { onClick: () => runCommand('quote'), style: { fontWeight: 700 } }),
        btn('ul', '\u2022 List', { onClick: () => runCommand('ul') }),
        btn('ol', '1. List', { onClick: () => runCommand('ol') }),
        btn('task', '\u2610 Task', { onClick: () => runCommand('task') }),
        btn('table', 'Table', { onClick: () => runCommand('table') }),
        btn('codeblock', '{ }', { onClick: () => runCommand('codeblock') }),
        btn('math', '\u03A3', { onClick: () => runCommand('math') }),
        btn('hr', '\u2014', { onClick: () => runCommand('hr') }),
      ];

      const rightControls = [
        btn('focus', 'Focus', {
          title: t('focusMode'),
          pressed: focusMode,
          onClick: () => setFocusMode((v) => !v),
        }),
        btn('typewriter', 'Typewriter', {
          title: t('typewriterMode'),
          pressed: typewriter,
          onClick: () => setTypewriter((v) => !v),
        }),
        btn('outline', 'Outline', {
          title: t('outline'),
          pressed: showOutline,
          onClick: () => setShowOutline((v) => !v),
        }),
        btn('find', 'Find', {
          title: t('findHint'),
          onClick: () => {
            setFindOpen(true);
            setTimeout(() => {
              if (findInputRef.current) findInputRef.current.focus();
            }, 0);
          },
        }),
        sep('sep-file'),
        btn('open-harness', 'Harness\u2026', { onClick: openHarness }),
        btn('open', 'Open', { onClick: openFile }),
        btn('save', 'Save', {
          title: saveBusy ? t('saving') : undefined,
          style: saveBusy ? { opacity: 0.6, cursor: 'default' } : undefined,
          onClick: saveBusy ? undefined : doSave,
        }),
        btn('download', 'Download', { onClick: saveMd }),
        btn('html', 'HTML', { onClick: exportHtml }),
        btn('print', 'PDF', { onClick: printPdf }),
        btn('help', 'Help', { onClick: () => setHelpOpen(true) }),
      ];

      const findBar = findOpen
        ? h('div', { className: 'plainmark-findbar', role: 'search' },
            h('input', {
              ref: findInputRef,
              value: findQuery,
              placeholder: t('findPlaceholder'),
              'aria-label': t('find'),
              onChange: (e) => {
                setFindQuery(e.target.value);
                recomputeFind(e.target.value, findRegex);
              },
              onKeyDown: (e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  const matches = findMatchesRef.current;
                  if (matches.length) {
                    const ed = editorRef.current;
                    if (ed) ed.gotoMatch(matches[(findIndex - 1 + matches.length) % matches.length]);
                    setFindIndex((i) => (i - 1 + matches.length) % matches.length + 1);
                  }
                }
              },
            }),
            h('span', { className: 'plainmark-find-count' },
              findCount ? (findIndex + '/' + findCount) : t('noMatches')),
            btn('find-prev', t('prev'), {
              onClick: () => {
                const matches = findMatchesRef.current;
                if (!matches.length) return;
                const ed = editorRef.current;
                if (ed) ed.gotoMatch(matches[(findIndex - 2 + matches.length) % matches.length]);
                setFindIndex((i) => (i - 2 + matches.length) % matches.length + 1);
              },
            }),
            btn('find-next', t('next'), {
              onClick: () => {
                const matches = findMatchesRef.current;
                if (!matches.length) return;
                const ed = editorRef.current;
                if (ed) ed.gotoMatch(matches[findIndex % matches.length]);
                setFindIndex((i) => (i % matches.length) + 1);
              },
            }),
            h('input', {
              value: findReplace,
              placeholder: t('replacePlaceholder'),
              'aria-label': t('replace'),
              onChange: (e) => setFindReplace(e.target.value),
            }),
            btn('replace', t('replace'), {
              onClick: () => {
                const ed = editorRef.current;
                const matches = findMatchesRef.current;
                if (!ed || !matches.length) return;
                const m = matches[(findIndex - 1 + matches.length) % matches.length];
                const block = ed.blocks[m.blockIdx];
                if (!block) return;
                const lines = block.text.split('\n');
                // Replace only the current match within its block, then commit.
                const before = block.text.slice(0, m.start);
                const after = block.text.slice(m.end);
                const newBlock = before + findReplace + after;
                const sourceLines = ed.source.split('\n');
                const blockLines = newBlock.split('\n');
                const next = sourceLines
                  .slice(0, block.start)
                  .concat(blockLines, sourceLines.slice(block.end + 1))
                  .join('\n');
                ed.setSource(next);
                recomputeFind(findQuery, findRegex);
              },
            }),
            btn('replace-all', t('replaceAll'), {
              onClick: () => {
                const ed = editorRef.current;
                if (!ed) return;
                ed.replaceAll(findQuery, findReplace, findRegex);
                recomputeFind(findQuery, findRegex);
              },
            }),
            h('label', null,
              h('input', {
                type: 'checkbox',
                checked: findRegex,
                onChange: (e) => {
                  setFindRegex(e.target.checked);
                  recomputeFind(findQuery, e.target.checked);
                },
              }),
              t('regex'),
            ),
            btn('find-close', '\u2715', {
              title: t('close'),
              onClick: () => {
                setFindOpen(false);
                const ed = editorRef.current;
                if (ed) ed.setHighlight([]);
              },
            }),
          )
        : null;

      const outlinePanel = showOutline
        ? h('aside', { className: 'plainmark-outline', 'aria-label': t('outline') },
            h('div', { className: 'plainmark-outline-title' }, t('outline')),
            outline.length
              ? outline.map((item) => h('button', {
                  key: item.idx,
                  type: 'button',
                  className: 'plainmark-outline-item',
                  style: { paddingLeft: 6 + (item.level - 1) * 12 },
                  title: item.text,
                  onClick: () => {
                    const ed = editorRef.current;
                    if (ed) ed.focusBlock(item.idx);
                  },
                }, item.text))
              : h('div', { className: 'plainmark-outline-empty' }, t('outlineEmpty')),
          )
        : null;

      const harnessCrumbs = React.useMemo(() => {
        const lvl = hChild || hParent;
        if (!lvl || !lvl.crumbs || !lvl.crumbs.length) return [];
        const homeIndex = lvl.home ? lvl.crumbs.findIndex((c) => c.path === lvl.home) : -1;
        if (homeIndex === -1) return lvl.crumbs;
        return [{ name: t('home'), path: lvl.home }].concat(lvl.crumbs.slice(homeIndex + 1));
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [hChild, hParent, t]);

      const harnessRow = (col, kind, entry) => {
        const selected = !!hSel && hSel.col === col && hSel.entry.path === entry.path;
        return h('span', { key: entry.path, role: 'listitem', className: 'plainmark-row-seat' },
          h('button', {
            type: 'button',
            'aria-current': selected ? 'true' : undefined,
            className: 'plainmark-row' + (selected ? ' plainmark-row-selected' : ''),
            title: entry.path,
            disabled: hLoading,
            onClick: () => selectHarnessRow(col, kind, entry),
            onDoubleClick: () => {
              if (kind === 'file') openHarnessFile(entry.path);
              else navigateHarness(entry.path);
            },
          },
            kind === 'file'
              ? h(PlainmarkFileIcon, { size: 16, className: 'plainmark-row-icon' })
              : selected
                ? h(PlainmarkFolderOpenIcon, { size: 16, className: 'plainmark-row-icon plainmark-row-icon-selected' })
                : h(PlainmarkFolderIcon, { size: 16, className: 'plainmark-row-icon' }),
            h('span', { className: 'plainmark-row-name' }, entry.name),
            kind === 'dir' ? h(PlainmarkChevronIcon, { size: 12, className: 'plainmark-row-chevron' }) : null,
          ));
      };

      const harnessColumn = (col, lvl) => h('div', { key: 'col-' + col + '-' + lvl.path, className: 'plainmark-column', role: 'list' },
        ...lvl.dirs
          .filter((d) => hShowHidden || !d.hidden)
          .map((d) => harnessRow(col, 'dir', d)),
        ...(lvl.files || [])
          .filter((f) => (hShowHidden || !f.hidden) && (hShowAllFiles || /\.(md|markdown|txt)$/i.test(f.name)))
          .map((f) => harnessRow(col, 'file', f)),
        lvl.files === null && !lvl.dirs.length
          ? h('div', { key: 'note', className: 'plainmark-dlg-note' }, t('harnessFilesScoped') + ' \u00B7 ' + lvl.path)
          : lvl.dirs.length === 0 && lvl.files && !lvl.files.length
            ? h('div', { key: 'empty', className: 'plainmark-dlg-note' }, t('emptyDir') + ' \u00B7 ' + lvl.path)
            : null,
        lvl.truncated ? h('div', { key: 'trunc', className: 'plainmark-dlg-note' }, t('truncatedNote')) : null,
      );

      const harnessDialog = harnessOpen
        ? h('div', {
            className: 'plainmark-modal-overlay',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': t('openHarness'),
            onClick: (e) => {
              if (e.target === e.currentTarget) setHarnessOpen(false);
            },
            onKeyDown: (e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                if (hPathEditing) {
                  setHPathEditing(false);
                  return;
                }
                setHarnessOpen(false);
              } else if (e.key === 'Enter' && e.target.tagName !== 'INPUT' && e.target.tagName !== 'BUTTON') {
                e.preventDefault();
                openHarnessSel();
              }
            },
          },
            h('div', { className: 'plainmark-dlg' },
              h('div', { className: 'plainmark-dlg-header' },
                h('h2', { className: 'plainmark-dlg-title' }, t('openHarness')),
                h('div', { className: 'plainmark-crumb-bar' },
                  h('span', { className: 'plainmark-crumb-trail' },
                    ...harnessCrumbs.map((c, i) => h('span', { key: c.path + ':' + i, className: 'plainmark-crumb-seat' },
                      i > 0 ? h(PlainmarkChevronIcon, { size: 12, className: 'plainmark-crumb-chevron' }) : null,
                      h('button', { type: 'button', className: 'plainmark-crumb', onClick: () => navigateHarness(c.path) }, c.name || '/'),
                    )),
                  ),
                  hPathEditing
                    ? h('input', {
                        className: 'plainmark-path-input',
                        value: hManualPath,
                        placeholder: t('pathPlaceholder'),
                        'aria-label': t('editPath'),
                        spellCheck: false,
                        autoFocus: true,
                        onChange: (e) => setHManualPath(e.target.value),
                        onKeyDown: (e) => {
                          e.stopPropagation();
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            submitHarnessPath();
                          } else if (e.key === 'Escape') {
                            setHPathEditing(false);
                          }
                        },
                      })
                    : h('button', {
                        type: 'button',
                        className: 'plainmark-crumb-edit',
                        'aria-label': t('editPath'),
                        title: t('editPath'),
                        onClick: () => {
                          setHManualPath('');
                          setHPathEditing(true);
                        },
                      }, h(PlainmarkEditIcon, { size: 14, className: 'plainmark-crumb-edit-glyph' })),
                ),
              ),
              h('div', { className: 'plainmark-dlg-content' },
                h('div', { className: 'plainmark-miller' },
                  hParent ? harnessColumn('parent', hParent) : null,
                  hParent && hChild ? h('div', { className: 'plainmark-divider' }) : null,
                  hChild ? harnessColumn('child', hChild) : null,
                ),
                hError ? h('div', { className: 'plainmark-dlg-error', role: 'alert' }, hError) : null,
                hLoading ? h('div', { className: 'plainmark-loading-float' }, t('loading')) : null,
              ),
              h('div', { className: 'plainmark-dlg-footer' },
                h('button', {
                  type: 'button',
                  className: 'plainmark-footer-toggle' + (hShowHidden ? ' plainmark-footer-toggle-active' : ''),
                  'aria-pressed': String(hShowHidden),
                  onClick: () => setHShowHidden((v) => !v),
                },
                  t('showHidden'),
                  hShowHidden ? h(PlainmarkCheckIcon, { size: 14 }) : null,
                ),
                h('button', {
                  type: 'button',
                  className: 'plainmark-footer-toggle' + (hShowAllFiles ? ' plainmark-footer-toggle-active' : ''),
                  'aria-pressed': String(hShowAllFiles),
                  onClick: () => setHShowAllFiles((v) => !v),
                },
                  t('showAllFiles'),
                  hShowAllFiles ? h(PlainmarkCheckIcon, { size: 14 }) : null,
                ),
                h('span', { className: 'plainmark-footer-gap' }),
                h('button', { type: 'button', className: 'plainmark-dlg-action', onClick: () => setHarnessOpen(false) }, t('cancel')),
                h('button', { type: 'button', className: 'plainmark-dlg-action plainmark-dlg-action-primary', disabled: !hSel, onClick: openHarnessSel }, t('open')),
              ),
            ),
          )
        : null;

      const saveAsDialog = saveAsOpen
        ? h('div', {
            className: 'plainmark-modal-overlay',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': t('saveAs'),
            onClick: (e) => {
              if (e.target === e.currentTarget) setSaveAsOpen(false);
            },
          },
            h('div', { className: 'plainmark-savedlg' },
              h('div', { className: 'plainmark-savedlg-title' }, t('saveAs')),
              h('div', { className: 'plainmark-savedlg-hint' }, t('saveAsHint')),
              h('input', {
                className: 'plainmark-savedlg-input',
                value: saveAsPath,
                placeholder: '/home/dshuser/data/notes/file.md',
                'aria-label': t('saveAsPath'),
                spellCheck: false,
                autoFocus: true,
                disabled: saveBusy,
                onChange: (e) => setSaveAsPath(e.target.value),
                onKeyDown: (e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    submitSaveAs();
                  } else if (e.key === 'Escape') {
                    setSaveAsOpen(false);
                  }
                },
              }),
              h('div', { className: 'plainmark-savedlg-actions' },
                h('button', { type: 'button', className: 'plainmark-dlg-action', disabled: saveBusy, onClick: () => setSaveAsOpen(false) }, t('cancel')),
                h('button', { type: 'button', className: 'plainmark-dlg-action plainmark-dlg-action-primary', disabled: saveBusy || !saveAsPath.trim(), onClick: submitSaveAs }, t('saveBtn')),
              ),
            ),
          )
        : null;

      const helpDialog = helpOpen
        ? h('div', {
            className: 'plainmark-modal-overlay',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': t('help'),
            onClick: (e) => {
              if (e.target === e.currentTarget) setHelpOpen(false);
            },
            onKeyDown: (e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                setHelpOpen(false);
              }
            },
          },
            h('div', { className: 'plainmark-dlg plainmark-help-dlg' },
              h('div', { className: 'plainmark-dlg-header' },
                h('h2', { className: 'plainmark-dlg-title' }, t('help')),
              ),
              h('div', { className: 'plainmark-dlg-content plainmark-help-content' },
                HELP_SECTIONS.map((sec) => h('section', { key: sec.id, className: 'plainmark-help-section' },
                  h('h3', { className: 'plainmark-help-heading' }, t(sec.titleKey)),
                  sec.noteKey ? h('div', { className: 'plainmark-help-note' }, t(sec.noteKey)) : null,
                  sec.items.map((item) => h('div', { key: item.descKey, className: 'plainmark-help-item' },
                    h('div', { className: 'plainmark-help-desc' }, t(item.descKey)),
                    h('pre', { className: 'plainmark-help-code' }, item.code),
                  )),
                )),
              ),
              h('div', { className: 'plainmark-dlg-footer' },
                h('span', { className: 'plainmark-footer-gap' }),
                h('button', { type: 'button', className: 'plainmark-dlg-action', autoFocus: true, onClick: () => setHelpOpen(false) }, t('close')),
              ),
            ),
          )
        : null;

      return h('div', {
        className: 'plainmark-page',
        onKeyDown,
      },
        h('style', null, CSS_TEXT),
        h('header', { className: 'plainmark-topbar' },
          h('input', {
            className: 'plainmark-docname',
            value: docName,
            'aria-label': t('docName'),
            spellCheck: false,
            onChange: (e) => {
              setDocName(e.target.value);
              const ed = editorRef.current;
              if (ed) ed.setFileName(e.target.value);
            },
          }),
          h('div', { className: 'plainmark-toolbar', role: 'toolbar', 'aria-label': t('toolbar') }, ...toolbar),
          h('div', { className: 'plainmark-topbar-right' }, ...rightControls),
        ),
        findBar,
        helpDialog,
        saveAsDialog,
        harnessDialog,
        h('div', { className: 'plainmark-body' },
          outlinePanel,
          h('div', { className: 'plainmark-scroll', ref: containerRef }),
        ),
        h('footer', { className: 'plainmark-status' },
          h('span', null, stats.words + ' ' + t('words')),
          h('span', null, stats.chars + ' ' + t('chars')),
          h('span', null, stats.lines + ' ' + t('lines')),
          h('span', null, stats.read + ' ' + t('readTime')),
          containerPath
            ? h('span', { className: 'plainmark-status-file', title: containerPath }, t('containerFile') + ' \u00B7 ' + containerPath)
            : null,
          saveMsg
            ? h('span', {
                className: 'plainmark-status-save ' + (saveMsg.kind === 'ok' ? 'plainmark-status-ok' : 'plainmark-status-err'),
                title: saveMsg.text,
                role: saveMsg.kind === 'ok' ? undefined : 'alert',
              }, saveMsg.text)
            : null,
        ),
        h('input', {
          ref: fileRef,
          type: 'file',
          accept: '.md,.markdown,.txt',
          style: { display: 'none' },
          onChange: onFileChosen,
          'aria-hidden': true,
          tabIndex: -1,
        }),
        h('iframe', { ref: printRef, className: 'plainmark-print-frame', title: t('print'), tabIndex: -1 }),
      );
    }

    /* ============================== locale =============================== */

    const dictionaries = {
      en: {
        panel: 'Plainmark editor',
        docName: 'Document name',
        toolbar: 'Formatting toolbar',
        h1: 'Heading 1',
        h2: 'Heading 2',
        h3: 'Heading 3',
        bold: 'Bold (Ctrl+B)',
        italic: 'Italic (Ctrl+I)',
        strike: 'Strikethrough',
        code: 'Inline code',
        link: 'Link (Ctrl+K)',
        quote: 'Blockquote',
        ul: 'Bulleted list',
        ol: 'Numbered list',
        task: 'Task list',
        table: 'Insert table',
        codeblock: 'Code block',
        math: 'Math block',
        hr: 'Horizontal rule',
        focusMode: 'Focus mode: dim everything except the current block',
        typewriterMode: 'Typewriter mode: keep the current line centered',
        outline: 'Outline',
        outlineEmpty: 'No headings yet',
        find: 'Find',
        findHint: 'Find and replace (Ctrl+F)',
        findPlaceholder: 'Find',
        replace: 'Replace',
        replacePlaceholder: 'Replace with',
        replaceAll: 'Replace all',
        next: 'Next match',
        prev: 'Previous match',
        regex: 'Regex',
        close: 'Close',
        noMatches: 'No matches',
        open: 'Open a Markdown file',
        save: 'Save to the Harness container (Ctrl+S)',
        saveBtn: 'Save',
        download: 'Download a Markdown copy',
        saveAs: 'Save as',
        saveAsHint: 'Enter an absolute path inside the Harness container. Saving overwrites the file when it already exists.',
        saveAsPath: 'Target file path',
        saving: 'Saving\u2026',
        saved: 'Saved',
        saveNeedAbs: 'Enter an absolute path starting with /',
        saveNoBackend: 'The Plainmark save backend is not active. Reload the page or check the plugin.',
        saveFailed: 'Save failed',
        help: 'Markdown syntax help',
        helpSecText: 'Text',
        helpHeadings: 'Headings — one to six # marks',
        helpEmphasis: 'Emphasis — bold, italic, strikethrough, inline code',
        helpQuote: 'Blockquote, callout, and horizontal rule',
        helpSecLists: 'Lists',
        helpBullet: 'Bullet list — two spaces of indent nests a level',
        helpNumbered: 'Numbered list',
        helpTask: 'Task list — click a checkbox in the editor to toggle it',
        helpSecLinks: 'Links & media',
        helpLink: 'Links and bare auto-links',
        helpImage: 'Images with alt text',
        helpWikiFoot: 'Wiki-style links and footnotes',
        helpSecTables: 'Tables',
        helpTable: 'Table with per-column alignment',
        helpSecCode: 'Code',
        helpFence: 'Fenced code block — the tag after the fence labels the language',
        helpSecMath: 'Math',
        helpMathNote: 'Math is typeset with KaTeX — place the caret on a formula to edit its LaTeX source.',
        diagramRendering: 'Rendering diagram…',
        diagramError: 'Diagram error',
        helpMathInline: 'Inline math with single dollar signs',
        helpMathBlock: 'Display math between double dollar signs',
        helpMathMatrix: 'Matrices and summations in LaTeX',
        helpSecDiagrams: 'Diagrams',
        helpDiagramNote: 'Diagrams are rendered with Mermaid — place the caret on a diagram to edit its source.',
        diagramRendering: '正在渲染图表…',
        diagramError: '图表错误',
        helpFlowchart: 'Flowchart — Mermaid source in a fenced block',
        helpSequence: 'Sequence diagram',
        exportHtml: 'Export standalone HTML',
        print: 'Print or save as PDF',
        words: 'words',
        chars: 'characters',
        lines: 'lines',
        readTime: 'min read',
        frontmatter: 'Front matter',
        taskToggle: 'Toggle task completion',
        openHarness: 'Open from Harness\u2026',
        showHidden: 'Show hidden',
        showAllFiles: 'All files',
        harnessFilesScoped: 'File listing works inside the session workspace; elsewhere browse folders and type the full file path below.',
        harnessUnavailable: 'Harness file access is unavailable in this session.',
        harnessNoSession: 'No active session; container file access needs one.',
        pathPlaceholder: '/absolute/path/to/file.md',
        openPath: 'Open path',
        loading: 'Loading\u2026',
        browseError: 'Could not browse the Harness filesystem.',
        tooLarge: 'File is too large to open (10 MB limit).',
        containerFile: 'Container file',
        truncatedNote: 'Directory truncated at 1000 entries.',
        emptyDir: 'Nothing to show here.',
        home: 'Home',
        open: 'Open',
        cancel: 'Cancel',
        editPath: 'Edit path',
      },
      zh: {
        panel: 'Plainmark 编辑器',
        docName: '文档名称',
        toolbar: '格式工具栏',
        h1: '一级标题',
        h2: '二级标题',
        h3: '三级标题',
        bold: '加粗（Ctrl+B）',
        italic: '斜体（Ctrl+I）',
        strike: '删除线',
        code: '行内代码',
        link: '链接（Ctrl+K）',
        quote: '引用块',
        ul: '无序列表',
        ol: '有序列表',
        task: '任务列表',
        table: '插入表格',
        codeblock: '代码块',
        math: '公式块',
        hr: '分隔线',
        focusMode: '专注模式：仅高亮当前块',
        typewriterMode: '打字机模式：当前行保持居中',
        outline: '大纲',
        outlineEmpty: '暂无标题',
        find: '查找',
        findHint: '查找与替换（Ctrl+F）',
        findPlaceholder: '查找',
        replace: '替换',
        replacePlaceholder: '替换为',
        replaceAll: '全部替换',
        next: '下一个匹配',
        prev: '上一个匹配',
        regex: '正则',
        close: '关闭',
        noMatches: '无匹配',
        open: '打开 Markdown 文件',
        save: '保存到 Harness 容器（Ctrl+S）',
        saveBtn: '保存',
        download: '下载 Markdown 副本',
        saveAs: '另存为',
        saveAsHint: '输入 Harness 容器内的绝对路径。若文件已存在，保存将覆盖它。',
        saveAsPath: '目标文件路径',
        saving: '保存中…',
        saved: '已保存',
        saveNeedAbs: '请输入以 / 开头的绝对路径',
        saveNoBackend: 'Plainmark 保存后端未激活。请刷新页面或检查插件。',
        saveFailed: '保存失败',
        help: 'Markdown 语法帮助',
        helpSecText: '文本',
        helpHeadings: '标题 —— 1 到 6 个 # 号',
        helpEmphasis: '强调 —— 粗体、斜体、删除线、行内代码',
        helpQuote: '引用、标注框与分隔线',
        helpSecLists: '列表',
        helpBullet: '无序列表 —— 缩进两个空格可嵌套',
        helpNumbered: '有序列表',
        helpTask: '任务列表 —— 点击编辑器中的复选框即可切换',
        helpSecLinks: '链接与媒体',
        helpLink: '链接与裸链接自动识别',
        helpImage: '带替代文本的图片',
        helpWikiFoot: 'Wiki 式链接与脚注',
        helpSecTables: '表格',
        helpTable: '表格与列对齐',
        helpSecCode: '代码',
        helpFence: '围栏代码块 —— 围栏后的标记注明语言',
        helpSecMath: '数学公式',
        helpMathNote: '公式以样式化源码展示；未内置 KaTeX 排版。',
        helpMathInline: '单个 $ 号包裹的行内公式',
        helpMathBlock: '双 $ 号包裹的独立公式',
        helpMathMatrix: 'LaTeX 矩阵与求和',
        helpSecDiagrams: '图表',
        helpDiagramNote: '图表源码以代码块展示；未包含 Mermaid 实时渲染。',
        helpFlowchart: '流程图 —— 围栏块中的 Mermaid 源码',
        helpSequence: '时序图',
        exportHtml: '导出独立 HTML',
        print: '打印或保存为 PDF',
        words: '词',
        chars: '字符',
        lines: '行',
        readTime: '分钟阅读',
        frontmatter: '前言',
        taskToggle: '切换任务完成状态',
        openHarness: '从 Harness 容器打开…',
        showHidden: '显示隐藏项',
        showAllFiles: '所有文件',
        harnessFilesScoped: '文件列表仅在会话工作区内可用；其他目录请浏览文件夹，或在下方输入完整文件路径。',
        harnessUnavailable: '当前会话无法访问 Harness 文件。',
        harnessNoSession: '没有活动会话；访问容器文件需要会话。',
        pathPlaceholder: '/绝对路径/文件.md',
        openPath: '打开路径',
        loading: '加载中…',
        browseError: '无法浏览 Harness 文件系统。',
        tooLarge: '文件过大，无法打开（上限 10 MB）。',
        containerFile: '容器文件',
        truncatedNote: '目录超过 1000 项，已截断。',
        emptyDir: '此处没有内容。',
        home: '主目录',
        open: '打开',
        cancel: '取消',
        editPath: '编辑路径',
      },
    };

    function baseNameOf(path) {
      const parts = String(path).split('/').filter(Boolean);
      return parts.length ? parts[parts.length - 1] : 'untitled.md';
    }

    // Remote faces resolve to { ok: true, value } / { ok: false, error }
    // envelopes (error carries .code); unwrap so callers see raw payloads.
    function unwrapRemote(result) {
      if (result && typeof result === 'object' && result.ok === true) return result.value;
      if (result && typeof result === 'object' && result.ok === false) {
        const e = result.error || {};
        const err = new Error(e.message || e.code || 'remote call failed');
        err.code = e.code;
        if (e.details !== undefined) err.details = e.details;
        throw err;
      }
      return result;
    }

    /** Client face over the Harness remotes: container directory browse + paged reads. */
    function createFilesFace(remote) {
      const MAX_BYTES = 10 * 1024 * 1024;
      const MAX_PAGES = 2000;
      const unwrap = unwrapRemote;
      return {
        get available() {
          return !!(remote && remote.workspaceFiles && remote.directoryPicker);
        },
        async listDirs(path, signal) {
          return unwrap(await remote.directoryPicker.list(path || undefined, signal));
        },
        async listWorkspaceFiles(sessionId, path, signal) {
          if (!sessionId) throw new Error('plainmark/no-session');
          return unwrap(await remote.workspaceFiles.list(sessionId, path, signal));
        },
        async readText(sessionId, path, signal) {
          if (!sessionId) throw new Error('plainmark/no-session');
          let text = '';
          let offset = 1;
          let total = 0;
          for (let page = 0; page < MAX_PAGES; page++) {
            const res = unwrap(await remote.workspaceFiles.read(sessionId, path, { offset }, signal));
            const chunk = res.text || '';
            total += chunk.length;
            if (total > MAX_BYTES) throw new Error('plainmark/too-large');
            text = text ? text + '\n' + chunk : chunk;
            if (res.eof || !res.lines) break;
            offset += res.lines;
          }
          return text;
        },
      };
    }

    /**
     * Client face over the host save backend: the `/plainmark-save` command
     * registered by this bundle's host half, run through the Harness command
     * runtime. The payload travels as one-line JSON because the command line
     * carries `rawInput` verbatim; the host keeps content out of the session
     * log (`recordInput: false`).
     */
    function createSaveBackend(remote) {
      const COMMAND_LINE = '/plainmark-save ';
      return {
        /**
         * Write `text` to the absolute container path `path`.
         * @returns the settled `{ commandId, result }`, or `undefined` when
         *   the command did not resolve (host half not active).
         */
        async save(sessionId, path, text) {
          if (!sessionId) {
            // Message carries the code so page-level error mapping localizes it.
            const err = new Error('plainmark/no-session');
            err.code = 'plainmark/no-session';
            throw err;
          }
          const envelope = await remote.commands.execute(
            sessionId,
            COMMAND_LINE + JSON.stringify({ path, text }),
            [],
          );
          return unwrapRemote(envelope);
        },
      };
    }

    return {
      inject: ['slots', 'locale', 'remote', 'remote.workspaceFiles', 'remote.directoryPicker', 'remote.commands'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, dictionaries), 'plainmark: dictionaries');
        const t = ctx.locale.bind(NS);
        const files = createFilesFace(ctx.remote);
        const save = createSaveBackend(ctx.remote);
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
          inject: () => ({ t, files, save }),
        }, PlainmarkPage));
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 20,
          locale: NS,
          label: () => t('panel'),
        }, PlainmarkIcon));
      },
    };
  },
});