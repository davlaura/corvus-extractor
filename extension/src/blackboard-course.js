/**
 * Downloads a Blackboard course into Downloads/<code>-<name>/ (injected into the course tab).
 *
 * Reads the course through Blackboard's public REST API using the user's own session, turns
 * pages into Markdown and asks the service worker to save every file as a regular download.
 *
 *   <code>-<name>/
 *   ├─ course.md                  type: course — metadata, instructors, units
 *   ├─ general/<folder>/…         blocks that are neither a unit nor a week
 *   ├─ unit-N/…                   unit-level material outside weeks
 *   ├─ week-NN/week.md + …        one folder per week
 *   ├─ announcements/<date>-<title>/announcement.md + files
 *   └─ instructors/<name>/instructor.md + photo
 *
 * Folder and file names are localized (see CorvusLib.NAMES); the `type` field is not.
 */
if (!window.corvusCourse) {
  window.corvusCourse = async (opts = {}) => {
    const L = globalThis.CorvusLib;
    const { t, NAMES: N, esc, slug, hash, md, toMd, pad2, localStamp } = L;
    const light = !!opts.light;   // skip complementary images
    let paused = !!opts.paused;   // throttle requests (also switched on automatically on HTTP 429)
    let autoPaused = false;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    // Messages to the worker never hang the page: each one is capped (10 min covers large files).
    const send = (msg, ms = 600000) => Promise.race([
      chrome.runtime.sendMessage(msg).catch((e) => ({ ok: false, error: e.message })),
      new Promise((r) => setTimeout(() => r({ ok: false, error: 'NO_RESPONSE' }), ms))
    ]);

    if (window.__corvusRunning) return;
    window.__corvusRunning = true;
    let cancelled = false;
    const ui = L.panel(t('courseTitle'));
    const status = (s) => { if (!cancelled) ui.status(s); };
    ui.button(t('btnCancel'), () => {
      cancelled = true;
      send({ type: 'CORVUS_CANCEL' }, 3000);
      send({ type: 'CORVUS_RUN', on: false }, 3000);
      window.__corvusRunning = false;
      ui.clearButtons();
      ui.error(t('courseCancelled'));
      ui.button(t('btnClose'), () => ui.close(), true);
    });
    status(t('courseReading'));
    send({ type: 'CORVUS_RUN', on: true, what: t('runCourse') }, 3000);

    try {
      // ---------- API ----------
      const m = location.href.match(/\/courses\/(_\d+_\d+)/) || location.href.match(/course_id=(_\d+_\d+)/);
      if (!m) throw new Error(t('errNoCourse'));
      const cid = m[1];
      const api = `${location.origin}/learn/api/public/v1`;

      // On 429 (rate limited) wait as instructed (or 10 s), retry up to 3 times and stay throttled.
      const get = async (url, tries = 0) => {
        if (paused) await sleep(500);
        const r = await fetch(url, { credentials: 'include', headers: { Accept: 'application/json' } });
        if (r.status === 429 && tries < 3) {
          if (!paused) { paused = true; autoPaused = true; }
          const wait = Math.min(60, Number(r.headers.get('retry-after')) || 10);
          status(t('courseRateLimited', [String(wait)]));
          await sleep(wait * 1000);
          return get(url, tries + 1);
        }
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      };
      const all = async (url) => {
        let out = [], next = url;
        while (next) {
          const d = await get(next);
          out = out.concat(d.results || []);
          next = d.paging && d.paging.nextPage ? location.origin + d.paging.nextPage : null;
          await sleep(80);
        }
        return out;
      };
      const children = (id) => all(`${api}/courses/${cid}/contents/${id}/children`);
      const attachments = async (id) => { try { return await all(`${api}/courses/${cid}/contents/${id}/attachments`); } catch { return []; } };
      const attUrl = (contentId, attId) => `${api}/courses/${cid}/contents/${contentId}/attachments/${attId}/download`;

      // ---------- course ----------
      const course = await get(`${api}/courses/${cid}`);
      const externalId = String(course.courseId || '');
      const code = externalId.split(/[-_\s]/)[0] || '';
      const { name, modality } = L.splitModality(course.name || cid);
      const base = slug(`${code} ${name}`, 'course');
      const warnings = [];
      let term = '';
      if (course.termId) { try { term = (await get(`${api}/terms/${course.termId}`)).name || ''; } catch { /* term is optional */ } }
      const module = (term.match(/-([A-Z])\s*$/i) || [])[1] || '';   // e.g. "2026-1-B" → "B"
      const courseStatus = course.closedComplete === true ? 'completed' : 'in_progress';

      // ---------- instructors ----------
      status(t('courseReadingInstructors'));
      const roleNames = {};
      try { for (const r of await all(`${api}/courseRoles?limit=100`)) roleNames[r.roleId] = r.nameForCourses || ''; } catch { /* fall back to role ids */ }
      const staff = [];
      try {
        for (const r of await all(`${api}/courses/${cid}/users?expand=user&limit=100`)) {
          const role = L.roleOf(r.courseRoleId, roleNames[r.courseRoleId]);
          const u = r.user || {};
          const fullName = `${(u.name && u.name.given) || ''} ${(u.name && u.name.family) || ''}`.replace(/\s+/g, ' ').trim();
          if (!role || !fullName || staff.some((p) => p.name === fullName)) continue;
          const av = u.avatar || {};
          staff.push({
            uid: r.userId || u.id || '', name: fullName, role, folder: slug(fullName, 'instructor'), email: (u.contact && u.contact.email) || '',
            // "default" avatars are Blackboard's placeholder silhouette.
            photos: /^default$/i.test(av.source || '') ? [] : [av.viewUrl, av.permanentUrl, `${api}/users/${r.userId || u.id}/avatar`].filter(Boolean).map((x) => new URL(x, location.origin).href)
          });
        }
      } catch (e) { warnings.push(t('warnInstructors', [e.message])); }

      // ---------- content tree ----------
      const strip = (s) => String(s || '').replace(/^[^\p{L}\p{N}]+/u, '').trim();      // drop leading emoji/bullets
      const sentence = (s) => (s && s === s.toUpperCase() && /\p{L}/u.test(s)) ? s.charAt(0) + s.slice(1).toLowerCase() : s;
      const nice = (s) => sentence(strip(s));
      const weekNum = (s) => { const w = strip(s).match(L.weekRx); return w ? +w[1] : null; };
      const unitNum = (s) => { const u = strip(s).match(L.unitRx); return u ? +u[1] : null; };
      const unitTitle = (s) => nice(strip(s).replace(L.unitPrefixRx, ''));
      const textOf = (html) => toMd(html, location.origin, () => '').replace(/\s+/g, ' ').trim();
      // Graded or interactive tools have no offline equivalent.
      const IGNORE = /asmt|assignment|forum|discussion|survey|test|bltiplacement|lti|toollink|blog|journal|wiki/i;
      const weekDir = (n) => `${N.week}-${pad2(n)}`;

      const weeks = new Map();     // number → { title, unit, available, id, description }
      const units = new Map();     // number → { title, description, weeks:Set }
      const pages = [];            // { dir, title, order, contentId, html }
      const files = [];            // { dir, url, name, label }
      const links = [];            // { dir, title, url }
      const folders = [];          // { dir, title, order, description }
      let ignored = 0, scanned = 0;

      async function walk(items, dir, ctx) {
        let order = 0;
        for (const c of items) {
          if (cancelled) return;
          order++; scanned++;
          status(t('courseReadingCount', [String(scanned)]));
          const handler = (c.contentHandler && c.contentHandler.id) || '';
          const raw = String(c.title || '').trim();
          // Ultra documents keep their body in a child named "ultraDocumentBody"; the parent has the real title.
          const isBody = /^ultraDocumentBody/i.test(raw);
          const title = isBody ? ctx.parentTitle : nice(raw) || t('untitled');
          const contentId = (isBody ? ctx.parentId : c.id) || '';   // a body child belongs to its parent document
          try {
            if (IGNORE.test(handler)) { ignored++; continue; }
            if (handler === 'resource/x-bb-externallink') {
              if (c.contentHandler.url) links.push({ dir, title, url: c.contentHandler.url });
              continue;
            }
            if (/folder|lesson/.test(handler)) {
              // Weeks and units are only recognised at the top of the hierarchy they belong to.
              const wn = ctx.week == null ? weekNum(raw) : null;
              const un = ctx.week == null && ctx.unit == null ? unitNum(raw) : null;
              const kids = await children(c.id);
              if (wn != null) {
                if (!weeks.has(wn)) {
                  weeks.set(wn, {
                    title: L.weekOnlyRx.test(strip(raw)) ? '' : nice(raw), unit: ctx.unit,
                    available: !(c.availability && /^no$/i.test(String(c.availability.available || ''))),
                    id: c.id, description: c.body ? textOf(c.body) : ''
                  });
                }
                if (ctx.unit != null && units.has(ctx.unit)) units.get(ctx.unit).weeks.add(wn);
                await walk(kids, weekDir(wn), { week: wn, unit: ctx.unit, parentTitle: title });
              } else if (un != null) {
                if (!units.has(un)) units.set(un, { title: unitTitle(raw), description: c.body ? textOf(c.body) : '', weeks: new Set() });
                await walk(kids, `${N.unit}-${un}`, { week: null, unit: un, parentTitle: title });
              } else {
                const sub = `${dir}/${slug(raw, '') || `${N.folder}-${order}`}`;
                folders.push({ dir: sub, title, order, contentId, description: c.body ? textOf(c.body) : '' });
                await walk(kids, sub, { ...ctx, parentTitle: title, parentId: c.id });
              }
              continue;
            }
            if (c.hasChildren) {
              if (c.body && c.body.trim()) pages.push({ dir, title, order, contentId, html: c.body });
              await walk(await children(c.id), dir, { ...ctx, parentTitle: title, parentId: c.id });
              continue;
            }
            if (c.body && c.body.trim()) pages.push({ dir, title, order, contentId, html: c.body });
            for (const a of await attachments(c.id)) {
              const url = attUrl(c.id, a.id);
              if (/^ultraDocumentBody/i.test(a.fileName || '')) {
                try {
                  const r = await fetch(url, { credentials: 'include' });
                  if (!r.ok) throw new Error(`HTTP ${r.status}`);
                  pages.push({ dir, title, order, contentId, html: await r.text() });
                } catch (e) { warnings.push(t('warnPage', [title, e.message])); }
                continue;
              }
              files.push({ dir, url, name: a.fileName || title, label: `${title} / ${a.fileName || ''}` });
            }
          } catch (e) {
            warnings.push(t('warnItem', [title, e.message]));
          }
        }
      }
      await walk(await all(`${api}/courses/${cid}/contents`), N.general, { week: null, unit: null, parentTitle: '' });

      // ---------- announcements ----------
      // One folder per announcement, date-prefixed so they sort chronologically on disk.
      status(t('courseReadingAnnouncements'));
      const anns = [];
      try {
        const used = new Set();
        const list = (await all(`${api}/courses/${cid}/announcements`)).filter((a) => !a.draft);
        list.sort((a, b) => Date.parse(a.created || a.modified || 0) - Date.parse(b.created || b.modified || 0));
        for (const a of list) {
          const title = strip(a.title) || t('announcementUntitled');
          const stamp = localStamp(a.created || a.modified);
          const day = stamp ? stamp.slice(0, 10) : 'no-date';
          let dir = `${N.announcements}/${day}-${slug(title, 'item')}`;
          for (let k = 2; used.has(dir); k++) dir = `${N.announcements}/${day}-${slug(title, 'item')}-${k}`;
          used.add(dir);
          const author = staff.find((p) => p.uid && p.uid === (a.creatorUserId || a.creator));
          const w = title.match(L.weekAnywhereRx);
          anns.push({
            dir, title, html: a.body || '',
            id: `announcement-${await hash(`${location.host}:${a.id}`)}`,
            date: stamp, author: author ? author.name : '', week: w ? +w[1] : undefined
          });
        }
      } catch (e) { warnings.push(t('warnAnnouncements', [e.message])); }

      // ---------- embedded files ----------
      // Course files embedded in page HTML are downloaded next to the page; the Markdown keeps a
      // placeholder until we know the saved name. Announcements get their own copy so each
      // announcement folder is self-contained.
      const embedded = new Map(); // key → { dir, url, name, label, img }
      for (const p of [...pages, ...anns]) {
        const isAnn = anns.includes(p);
        p.md = toMd(p.html, location.origin, (url, hint, isImg) => {
          const key = (isAnn ? `${p.dir}|` : '') + url.replace(/[?#].*$/, '');
          if (!embedded.has(key)) {
            embedded.set(key, {
              dir: p.dir, url, name: hint, label: `${p.title} / ${hint || t('embeddedFile')}`,
              img: !!isImg || /\.(png|jpe?g|gif|webp|svg|bmp)(\?|$)/i.test(hint || url)
            });
          }
          return `⟦F:${key}⟧`;
        });
      }

      // ---------- downloads ----------
      const jobs = [
        ...files.map((f) => ({ kind: 'file', dir: `${base}/${f.dir}`, url: f.url, name: f.name, label: f.label })),
        ...[...embedded.entries()].filter(([, f]) => !(light && f.img)).map(([key, f]) => ({
          kind: 'file', dir: `${base}/${f.dir}`, url: f.url, name: f.name, label: f.label, key, embedded: true,
          extrasDir: N.extras, light
        })),
        ...links.map((l) => ({ kind: 'link', dir: `${base}/${l.dir}`, url: l.url, label: l.title, title: l.title })),
        ...staff.filter((p) => p.photos.length).map((p) => ({ kind: 'photo', dir: `${base}/${N.instructors}/${p.folder}`, urls: p.photos, photoName: N.photo, label: t('photoOf', [p.name]) }))
      ];
      const results = [];
      for (let i = 0; i < jobs.length && !cancelled; i++) {
        status(t('courseDownloading'));
        ui.progress(i, jobs.length + 1, jobs[i].label);
        if (paused && i > 0) await sleep(1500);
        let r;
        try { r = await send({ type: 'CORVUS_JOB', job: { ...jobs[i], retryServer: true } }); } catch (e) { r = { ok: false, error: e.message }; }
        if (r && r.slowDown && !paused) { paused = true; autoPaused = true; }
        results.push({ job: jobs[i], ...(r || { ok: false, error: 'NO_RESPONSE' }) });
      }

      // Resolve embedded-file placeholders: saved name, nothing (light mode) or "unavailable".
      const saved = new Map();
      for (const r of results) if (r.job.embedded) saved.set(r.job.key, r.ok ? { name: r.name, mime: r.mime || '' } : (r.skippedLight ? null : undefined));
      if (light) for (const [key, f] of embedded) if (f.img) saved.set(key, null);
      const isImage = (n) => /^image\//.test(n.mime) || /\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(n.name);
      const fill = (s) => s.replace(/⟦F:([^⟧]+)⟧/g, (_, k) => {
        const n = saved.get(k);
        if (n === null) return '';
        if (!n) return `📎 *${t('fileUnavailable')}*`;
        return isImage(n) ? `![${n.name}](${encodeURI(n.name)})` : `📎 [${n.name}](${encodeURI(n.name)})`;
      }).replace(/\n{3,}/g, '\n\n').trim();

      // Links that were not files stay as links in a per-folder links file.
      const linksByDir = new Map();
      for (const r of results.filter((x) => x.job.kind === 'link' && !x.ok)) {
        if (!linksByDir.has(r.job.dir)) linksByDir.set(r.job.dir, []);
        linksByDir.get(r.job.dir).push(r.job);
        warnings.push(t('warnWebLink', [r.job.title, N.linksFile]));
      }
      for (const r of results.filter((x) => !x.ok && !x.skippedLight && x.job.kind !== 'link')) warnings.push(`${r.job.label}: ${L.errText(r.error)}`);

      // ---------- Markdown ----------
      status(t('courseSaving'));
      const texts = [];
      const add = (path, text) => texts.push({ kind: 'text', path: `${base}/${path}`, text });
      const weekNums = [...weeks.keys()].sort((a, b) => a - b);
      const courseId = `bb-${slug(code, 'course')}-${await hash(`${location.host}:${cid}`)}`;
      const lang = chrome.i18n.getUILanguage().split('-')[0];

      add(N.courseFile, md({
        type: 'course', format: 1, version: chrome.runtime.getManifest().version, id: courseId, name, code, modality, term, module, status: courseStatus,
        weeks: Math.max(weekNums.length ? weekNums.at(-1) : 0, 8),   // floor of 8: a typical module length, so early downloads still get a full week grid
        language: lang,
        instructors: staff.map((p) => ({ folder: p.folder, role: p.role })),
        units: [...units.entries()].sort((a, b) => a[0] - b[0]).map(([n, u]) => ({ number: n, title: u.title, description: u.description, weeks: [...u.weeks].sort((a, b) => a - b) })),
        source: { platform: 'blackboard', course_id: cid, external_id: externalId, url: location.href.split('#')[0], extracted: new Date().toISOString().slice(0, 10) }
      }));
      for (const n of weekNums) {
        const w = weeks.get(n);
        add(`${weekDir(n)}/${N.weekFile}`, md({ type: 'week', id: `${courseId}-w${pad2(n)}`, number: n, title: w.title, unit: w.unit ?? undefined, available: w.available, source: { content_id: w.id } }, w.description));
      }
      for (const f of folders) add(`${f.dir}/${N.folderFile}`, md({ type: 'folder', title: f.title, order: f.order, source: f.contentId ? { content_id: f.contentId } : undefined }, f.description));
      const usedPages = new Set();
      for (const p of pages) {
        const stem = slug(p.title, '') || `${N.page}-${p.order}`;
        let file = `${p.dir}/${stem}.md`;
        for (let k = 2; usedPages.has(file); k++) file = `${p.dir}/${stem}-${k}.md`;
        usedPages.add(file);
        add(file, md({ type: 'page', title: p.title, order: p.order, source: p.contentId ? { content_id: p.contentId } : undefined }, `# ${p.title}\n\n${fill(p.md)}`));
      }
      for (const a of anns) {
        add(`${a.dir}/${N.announcementFile}`, md({ type: 'announcement', id: a.id, title: a.title, date: a.date, author: a.author, week: a.week }, `# ${a.title}\n\n${fill(a.md)}`));
      }
      if (anns.length) {
        // Human-readable index only; Corvus discovers announcements by their own files.
        const rows = anns.map((a) => { const f = a.dir.split('/')[1]; return `| ${a.date || '—'} | ${a.title.replace(/\|/g, '/')} | [${f}](${encodeURI(f)}/${N.announcementFile}) |`; }).join('\n');
        add(`${N.announcements}/${N.announcementIndexFile}`, md({ type: 'announcement_index' }, `# ${t('mdAnnouncements')}\n\n| ${t('mdDate')} | ${t('mdTitle')} | ${t('mdFolder')} |\n|---|---|---|\n${rows}`));
      }
      for (const [dir, ls] of linksByDir) {
        texts.push({ kind: 'text', path: `${dir}/${N.linksFile}`, text: md({ type: 'links' }, `# ${t('mdLinks')}\n\n${ls.map((l) => `- [${l.title}](${l.url})`).join('\n')}`) });
      }
      for (const p of staff) {
        add(`${N.instructors}/${p.folder}/${N.instructorFile}`, md({ type: 'instructor', id: `instructor-${p.folder}`, name: p.name, role: p.role, email: p.email }, `## ${t('mdNotes')}\n`));
      }

      let courseFileId = null;
      for (let i = 0; i < texts.length && !cancelled; i++) {
        status(t('courseSaving'));
        ui.progress(jobs.length + i / texts.length, jobs.length + 1, texts[i].path.split('/').pop());
        const r = await send({ type: 'CORVUS_JOB', job: texts[i] });
        if (r && r.ok && texts[i].path === `${base}/${N.courseFile}`) courseFileId = r.id;
        if (!r || !r.ok) warnings.push(t('warnSave', [texts[i].path, L.errText(r && r.error)]));
      }
      if (!cancelled) await send({ type: 'CORVUS_HISTORY', entry: { base, name, code, cid, date: new Date().toISOString() } });

      // ---------- report ----------
      if (cancelled) return;
      const okFiles = results.filter((r) => r.ok && r.job.kind !== 'photo').length;
      const okPhotos = results.filter((r) => r.ok && r.job.kind === 'photo').length;

      ui.clearButtons();
      ui.progress(1, 1, '');
      ui.ok(t('courseDone', [base]));
      ui.html(
        `<p><b>${esc(name)}</b> · ${esc(code)}${term ? ' · ' + esc(term) : ''}</p><ul>` +
        `<li>${esc(t('repInstructors', [String(staff.length), String(okPhotos)]))}</li>` +
        `<li>${esc(t('repUnitsWeeks', [String(units.size), weekNums.join(', ') || '—']))}</li>` +
        `<li>${esc(t('repContent', [String(pages.length), String(anns.length), String(okFiles)]))}</li>` +
        `<li>${esc(t('repTexts', [String(texts.length)]))}</li>` +
        (light ? `<li>${esc(t('repLight'))}</li>` : '') +
        (autoPaused ? `<li>${esc(t('repAutoPaused'))}</li>` : (paused ? `<li>${esc(t('repPaused'))}</li>` : '')) +
        `<li>${esc(t('repIgnored', [String(ignored)]))}</li></ul>` +
        (warnings.length
          ? `<details class="warn"><summary>${esc(t('repWarnings', [String(warnings.length)]))}</summary><ul>${warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></details>`
          : `<p class="ok">${esc(t('repNoWarnings'))}</p>`) +
        L.stepsBox('warn', t('recordingsSeparateTitle'), [
          [t('recordingsStep1'), t('recordingsStep1Hint')],
          [t('recordingsStep2'), t('recordingsStep2Hint')],
          [t('stepPressIcon'), t('stepPressIconHint')]
        ])
      );
      if (courseFileId != null) ui.button(t('btnShowFolder'), () => send({ type: 'CORVUS_SHOW', downloadId: courseFileId }));
      ui.button(t('btnClose'), () => ui.close(), true);
    } catch (e) {
      if (cancelled) return;
      ui.clearButtons();
      ui.error(t('errGeneric', [e.message || String(e)]));
      ui.button(t('btnClose'), () => ui.close(), true);
    } finally {
      window.__corvusRunning = false;
      send({ type: 'CORVUS_RUN', on: false }, 3000);
    }
  };
}
