/**
 * Shared helpers for every extension context (popup, injected course script, Class content script).
 *
 * Injected with chrome.scripting more than once into the same tab, so the module is guarded
 * and exposed as a single global (`globalThis.CorvusLib`).
 */
if (!globalThis.CorvusLib) {
  globalThis.CorvusLib = (() => {
    // ---------- i18n ----------

    /** Localized UI string. Falls back to the key so a missing translation is visible, not blank. */
    const t = (key, subs) => chrome.i18n.getMessage(key, subs) || key;

    /**
     * Names the user sees on disk (folders and file names). They follow Chrome's UI language;
     * what Corvus reads is the `type` field inside each Markdown file, never these names.
     */
    const NAMES = {
      general: t('dirGeneral'),
      week: t('dirWeek'),
      unit: t('dirUnit'),
      folder: t('dirFolder'),
      page: t('dirPage'),
      announcements: t('dirAnnouncements'),
      instructors: t('dirInstructors'),
      lecture: t('dirLecture'),
      support: t('dirSupportSession'),
      tutoring: t('dirTutoring'),
      unclassified: t('dirUnclassified'),
      extras: t('dirExtras'),
      courseFile: t('fileCourse'),
      weekFile: t('fileWeek'),
      folderFile: t('fileFolder'),
      announcementFile: t('fileAnnouncement'),
      announcementIndexFile: t('fileAnnouncementIndex'),
      linksFile: t('fileLinks'),
      instructorFile: t('fileInstructor'),
      recordingFile: t('fileRecording'),
      transcript: t('fileTranscript'),
      photo: t('filePhoto')
    };

    // ---------- text helpers ----------

    const pad2 = (n) => String(n).padStart(2, '0');

    /** Escapes text for innerHTML. Every course-provided string must go through this. */
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    /** Filesystem-safe ASCII slug; also neutralizes path tricks like "..". */
    function slug(s, fallback = 'item') {
      const x = String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
        .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '');
      return x || fallback;
    }

    /** Short stable id (SHA-1, base36): the same Blackboard object always maps to the same id. */
    async function hash(s, len = 8) {
      const h = new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s)));
      let x = 0n;
      for (const b of h) x = (x << 8n) | BigInt(b);
      return x.toString(36).padStart(len, '0').slice(0, len);
    }

    /** "YYYY-MM-DD HH:MM" in local time, or '' for invalid input. */
    function localStamp(value) {
      const d = new Date(value);
      if (isNaN(d)) return '';
      return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    }

    /** Worker error codes → localized text. Chrome download errors (e.g. SERVER_FAILED) pass through. */
    const ERRORS = {
      NO_RESPONSE: 'errNoResponse', HTML_INSTEAD_OF_FILE: 'errHtmlInsteadOfFile', NO_PHOTO_URL: 'errNoPhotoUrl',
      NOT_AN_IMAGE: 'errNotAnImage', INVALID_JOB: 'errInvalidJob', INVALID_URL: 'errInvalidUrl', INTERRUPTED: 'errInterrupted'
    };
    function errText(code) {
      const raw = String(code || 'NO_RESPONSE');
      const [head, ...rest] = raw.split(' ');
      return ERRORS[head] ? [t(ERRORS[head]), ...rest].join(' ') : raw;
    }

    // ---------- YAML front matter ----------

    // Strings are always JSON-quoted (valid YAML for any content); empty values are omitted
    // so consumers can treat "missing" and "unknown" the same way.
    const scalar = (v) => (typeof v === 'number' || typeof v === 'boolean' ? String(v) : JSON.stringify(String(v)));

    function yaml(obj, pad = '') {
      let out = '';
      for (const [k, v] of Object.entries(obj)) {
        if (v === undefined || v === null || v === '') continue;
        if (Array.isArray(v)) {
          if (!v.length) continue;
          if (v.every((x) => typeof x !== 'object')) { out += `${pad}${k}: [${v.map(scalar).join(', ')}]\n`; continue; }
          out += `${pad}${k}:\n`;
          for (const item of v) out += `${pad}  - ${yaml(item, pad + '    ').replace(/^\s+/, '')}`;
          continue;
        }
        if (typeof v === 'object') { const inner = yaml(v, pad + '  '); if (inner) out += `${pad}${k}:\n${inner}`; continue; }
        out += `${pad}${k}: ${scalar(v)}\n`;
      }
      return out;
    }

    /** Markdown document with YAML front matter. */
    const md = (front, body = '') => `---\n${yaml(front)}---\n${body ? '\n' + body.trim() + '\n' : ''}`;

    // ---------- HTML → Markdown ----------

    /**
     * Converts Blackboard HTML to Markdown.
     * Files hosted by Blackboard (/bbcswebdav/) are not linked directly: they are handed to
     * `register(url, suggestedName, isImage)`, which returns a placeholder that is replaced by
     * the real local file name once the download finishes. Only http(s) links survive, so
     * `javascript:` and similar schemes from course content never reach the output.
     */
    function toMd(html, origin, register) {
      const abs = (u) => { try { const x = new URL(u, origin); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch { return ''; } };
      const isBb = (u) => /\/bbcswebdav\//.test(u);
      const looksUrl = (s) => /^https?:\/\//i.test(s) || /bbcswebdav/.test(s);
      const fileInfo = (el) => { try { return JSON.parse(el.getAttribute('data-bbfile') || '{}'); } catch { return {}; } };

      function conv(node) {
        let out = '';
        for (const n of node.childNodes) {
          if (n.nodeType === 3) { out += n.textContent.replace(/\s+/g, ' '); continue; }
          if (n.nodeType !== 1) continue;
          const tag = n.tagName.toLowerCase();
          if (/^h[1-6]$/.test(tag)) { out += `\n\n${'#'.repeat(Math.min(6, +tag[1] + 1))} ${conv(n).trim()}\n\n`; continue; }
          switch (tag) {
            case 'script': case 'style': case 'noscript': break;
            case 'img': {
              const src = abs(n.getAttribute('src'));
              const alt = n.getAttribute('alt') || '';
              if (src && isBb(src)) out += `\n\n${register(src, alt, true)}\n\n`;
              else if (src) out += `![${alt || 'image'}](${src})`;
              break;
            }
            case 'p': case 'div': case 'section': case 'article': out += `\n\n${conv(n).trim()}\n\n`; break;
            case 'br': out += '  \n'; break;
            case 'hr': out += '\n\n---\n\n'; break;
            case 'strong': case 'b': { const s = conv(n).trim(); if (s) out += `**${s}** `; break; }
            case 'em': case 'i': { const s = conv(n).trim(); if (s) out += `*${s}* `; break; }
            case 'a': {
              const href = abs(n.getAttribute('href'));
              const text = conv(n).trim();
              if (href && isBb(href)) {
                const f = fileInfo(n);
                const hint = f.linkName || (text && !looksUrl(text) ? text : '');
                out += `\n\n${register(href, hint, /^image\//i.test(f.mimeType || ''))}\n\n`;
                break;
              }
              out += href ? `[${text && !looksUrl(text) ? text : href}](${href})` : text;
              break;
            }
            case 'ul': case 'ol': {
              let i = 1;
              out += '\n\n';
              for (const li of n.children) {
                if (li.tagName.toLowerCase() !== 'li') continue;
                const s = conv(li).trim().replace(/\n+/g, '\n  ');
                if (s) out += (tag === 'ol' ? `${i++}. ` : '- ') + s + '\n';
              }
              out += '\n';
              break;
            }
            case 'table': {
              const rows = [...n.querySelectorAll('tr')];
              if (!rows.length) break;
              out += '\n\n';
              rows.forEach((tr, ri) => {
                const cells = [...tr.children].map((c) => conv(c).trim().replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\s*\n+\s*/g, ' '));
                out += `| ${cells.join(' | ')} |\n`;
                if (ri === 0) out += `|${cells.map(() => ' --- ').join('|')}|\n`;
              });
              out += '\n';
              break;
            }
            case 'pre': out += `\n\n\`\`\`\n${n.textContent}\n\`\`\`\n\n`; break;
            case 'code': out += '`' + n.textContent + '`'; break;
            case 'blockquote': out += '\n\n' + conv(n).trim().split('\n').map((l) => '> ' + l).join('\n') + '\n\n'; break;
            default: out += conv(n);
          }
        }
        return out;
      }

      // DOMParser builds an inert document: scripts and handlers in course HTML never run.
      return conv(new DOMParser().parseFromString(html || '', 'text/html').body)
        .replace(/(\*{1,2}) ([.,;:!?)])/g, '$1$2').replace(/[ \t]+\n/g, '\n').replace(/ {2,}(?!\n)/g, ' ')
        .replace(/\n{3,}/g, '\n\n').trim();
    }

    // ---------- on-page panel ----------

    /**
     * Progress/report panel pinned bottom-right (Chrome's download bubble lives top-right).
     * Rendered in a closed-off shadow root so the host page's CSS cannot restyle it.
     * `html()` receives markup built by our own code; any course text inside must be escaped.
     */
    function panel(title) {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;bottom:16px;right:16px;z-index:2147483647';
      const root = host.attachShadow({ mode: 'open' });
      root.innerHTML = `<style>
        .p{width:400px;max-height:70vh;overflow:auto;background:#1e1e24;color:#eee;font:13px/1.45 system-ui,sans-serif;border-radius:10px;padding:14px;box-shadow:0 8px 30px #0008}
        h3{margin:0 0 8px;font-size:15px} .ok{color:#7ddc8f} .bad{color:#ff8a80} p{margin:6px 0}
        .bar{height:10px;background:#3a3a44;border-radius:5px;overflow:hidden;margin:8px 0 4px}
        .bar div{height:100%;width:0;background:#6a5cff;transition:width .3s}
        .pct{display:flex;justify-content:space-between;font-size:12px;color:#bbb}
        .now{font-size:12px;color:#bbb;margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        ul{padding-left:16px;margin:4px 0} li{margin:2px 0}
        details{margin:8px 0} summary{cursor:pointer;color:#a99fff;font-weight:600;list-style:none}
        summary::-webkit-details-marker{display:none} summary::after{content:' ▸'} details[open] summary::after{content:' ▾'}
        details.warn summary{color:#ffcc80}
        .box{margin-top:10px;padding:10px 12px;border-radius:8px}
        .box b{display:block;margin-bottom:6px} .box small{font-size:11px;font-weight:400}
        .box.warn{background:#3a2f12;color:#ffe08a} .box.warn small{color:#d9c27a}
        .box.info{background:#2a2a33;color:#ddd} .box.info small{color:#9a9aa8}
        .step{display:flex;gap:8px;align-items:center;margin:5px 0}
        .step i{flex:none;width:20px;height:20px;border-radius:50%;display:grid;place-items:center;font:700 12px system-ui;font-style:normal}
        .box.warn .step i{background:#ffcc4d;color:#3a2f12} .box.info .step i{background:#6a5cff;color:#fff}
        button{margin:8px 6px 0 0;padding:7px 10px;border:0;border-radius:6px;background:#6a5cff;color:#fff;font-weight:600;cursor:pointer} button.s{background:#3a3a44}</style>
        <div class="p"><h3>🐦‍⬛ ${esc(title)}</h3><div id="st">${esc(t('panelPreparing'))}</div>
        <div id="pg" hidden><div class="bar"><div id="b"></div></div><div class="pct"><span id="pc">0%</span><span id="eta"></span></div><div class="now" id="now"></div></div>
        <div id="out"></div><div id="btns"></div></div>`;
      document.documentElement.appendChild(host);
      const $ = (id) => root.getElementById(id);
      const started = Date.now();
      return {
        status(text) { $('st').textContent = text; },
        ok(text) { $('st').innerHTML = `<span class="ok">${esc(text)}</span>`; },
        error(text) { $('st').innerHTML = `<span class="bad">${esc(text)}</span>`; },
        /** `done`/`total` are work units (fractions allowed while a file streams); `now` is the current item label. */
        progress(done, total, now) {
          $('pg').hidden = false;
          const pct = total ? Math.min(100, Math.round((done / total) * 100)) : 0;
          $('b').style.width = pct + '%';
          $('pc').textContent = t('panelProgress', [String(pct), String(Math.floor(done)), String(total)]);
          const elapsed = (Date.now() - started) / 1000;
          if (done > 0 && done < total) {
            const left = Math.round((elapsed / done) * (total - done));
            $('eta').textContent = left > 90 ? t('panelEtaMinutes', [String(Math.round(left / 60))]) : t('panelEtaSeconds', [String(left)]);
          } else $('eta').textContent = '';
          if (now != null) $('now').textContent = now;
        },
        html(markup) { $('out').innerHTML = markup; },
        button(label, onClick, secondary) {
          const b = document.createElement('button');
          b.textContent = label;
          if (secondary) b.className = 's';
          b.onclick = onClick;
          $('btns').appendChild(b);
        },
        clearButtons() { $('btns').innerHTML = ''; },
        close() { host.remove(); }
      };
    }

    /** Numbered "how to" box used in reports. `steps` are plain strings; `hints` optional small text. */
    function stepsBox(kind, title, steps, note = '') {
      const rows = steps.map(([text, hint], i) => `<div class="step"><i>${i + 1}</i><span>${esc(text)}${hint ? ` <small>${esc(hint)}</small>` : ''}</span></div>`).join('');
      return `<div class="box ${kind}"><b>${esc(title)}${note ? ` <small>${esc(note)}</small>` : ''}</b>${rows}</div>`;
    }

    // ---------- course vocabulary (Spanish · English · Portuguese) ----------

    // Blackboard has no structured "week" or "unit" concept: instructors encode it in titles,
    // so we recognise the common words in the three languages the extension targets.
    const W = {
      week: 'semana|week|wk',
      unit: 'unidad|unidade|unit|m[óo]dulo|module',
      num: '(?:n[º°o._]*\\s*:?\\s*)?'
    };
    const weekRx = new RegExp(`^(?:${W.week})\\s*${W.num}(\\d{1,3})\\b`, 'i');
    const weekOnlyRx = new RegExp(`^(?:${W.week})\\s*${W.num}\\d{1,3}\\s*$`, 'i');
    const unitRx = new RegExp(`^(?:${W.unit})\\s*${W.num}(\\d{1,3})\\b`, 'i');
    const unitPrefixRx = new RegExp(`^(?:${W.unit})\\s*${W.num}\\d{1,3}\\s*[:.\\-–|]?\\s*`, 'i');
    /** Same as weekRx but matches anywhere in a title ("ACTIVITIES WEEK 3"). */
    const weekAnywhereRx = new RegExp(`(?:^|[^\\p{L}])${weekRx.source.slice(1)}`, 'iu');

    /**
     * Maps a Blackboard course role (id + display name) to our staff roles:
     * 'instructor' | 'assistant' | 'tutor', or null for students and guests.
     * Unknown staff roles default to 'assistant' — safer than promoting them to instructor.
     */
    function roleOf(id, name = '') {
      const x = `${id || ''} ${name || ''}`.toLowerCase();
      if (/student|alumno|estudiante|aluno|learner|guest|invitado|convidado/.test(x)) return null;
      if (/assist|asistente|ayudante|monitor|aprendizaje a distancia|\bad\b|\baa\b/.test(x)) return 'assistant';
      if (/tutor/.test(x)) return 'tutor';
      if (/instructor|teacher|professor|profesor|docente/.test(x)) return 'instructor';
      return 'assistant';
    }

    /** "Calculus 1 - Virtual" → { name: "Calculus 1", modality: "Virtual" }. */
    function splitModality(raw) {
      const m = String(raw || '').match(/^(.*?)\s*(?:[-–|]\s*|\(\s*)(virtual|presencial|semipresencial|online|en l[íi]nea|remot[oa]|blended|h[íi]brid[oa]|hybrid)\s*\)?\s*$/i);
      if (!m) return { name: String(raw || '').trim(), modality: '' };
      const mod = m[2].toLowerCase();
      return { name: m[1].trim(), modality: mod.charAt(0).toUpperCase() + mod.slice(1) };
    }

    return {
      t, errText, NAMES, pad2, esc, slug, hash, localStamp, yaml, md, toMd, panel, stepsBox,
      weekRx, weekOnlyRx, unitRx, unitPrefixRx, weekAnywhereRx, roleOf, splitModality
    };
  })();
}
