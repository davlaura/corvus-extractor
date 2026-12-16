/**
 * Content script for Class (*.class.com), including when Class is embedded inside Blackboard.
 *
 * Detects which Class "zone" is on screen (the default room or a named one such as a support
 * room) and downloads only that zone's recordings: screen-share video, transcript and a
 * recording.md, each into the week it belongs to.
 *
 * In the default zone, recordings from different staff can be mixed (lectures and assistant
 * sessions share a room), so each recording is assigned by who spoke the most.
 */
let ctx = null;          // { listUrl, schoolId, classId, headers } captured by class-hook.js
let running = false;
let cancelled = false;
let paused = false;
let autoPaused = false;

const CLASS_HEADERS = ['user_uuid', 'x-class-user-uuid'];
const LIST_PATH = /^\/recording\/v1\/schools\/[^/]+\/class\/[^/]+\/recordings$/;

/** The page can post anything to window: accept only well-formed captures from class-hook.js. */
function validCapture(e) {
  if (e.source !== window || e.origin !== location.origin) return null;
  const m = e.data;
  if (!m || m.source !== 'corvus-hook' || m.type !== 'CAPTURE' || !m.data) return null;
  let u;
  try { u = new URL(m.data.listUrl); } catch { return null; }
  if (u.protocol !== 'https:' || !/(^|\.)class\.com$/.test(u.hostname) || !LIST_PATH.test(u.pathname)) return null;
  const headers = {};
  for (const [k, v] of Object.entries(m.data.headers || {})) {
    if (CLASS_HEADERS.includes(String(k).toLowerCase()) && typeof v === 'string' && v.length < 200) headers[k] = v;
  }
  return { listUrl: u.href, schoolId: String(m.data.schoolId), classId: String(m.data.classId), headers };
}

window.addEventListener('message', (e) => {
  const d = validCapture(e);
  if (!d) return;
  // Not every Class request carries the identity headers; keep the last ones we saw.
  ctx = { ...d, headers: Object.keys(d.headers).length ? d.headers : (ctx && ctx.headers) || {} };
});

/**
 * Zone currently on screen. Named zones show "Back / <zone name>" at the top; the default
 * zone has no breadcrumb. The linked-classes list is not a zone at all.
 */
function zoneInfo() {
  const { t } = globalThis.CorvusLib;
  const text = (document.body && document.body.innerText) || '';
  if (/clases enlazadas|linked classes|aulas vinculadas/i.test(text.slice(0, 600))) return { list: true };
  const back = [...document.querySelectorAll('a,button,span,div')].find((el) => /^\s*←?\s*(volver|back|voltar)\s*$/i.test(el.textContent || ''));
  if (back && back.parentElement) {
    const bar = (back.parentElement.innerText || '').replace(/←?\s*(volver|back|voltar)/i, '').trim();
    const parts = bar.split(/\s\/\s/);
    if (parts.length > 1) return { zone: parts.slice(1).join(' / ').trim(), explicit: true };
  }
  return { zone: t('zoneDefault') };
}

const DAY = 864e5;
const MIN_SECONDS = 300;   // shorter recordings are tests or dropped connections
const mondayOf = (ts) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Class API call with the captured identity headers; backs off on HTTP 429. */
async function api(url, tries = 0) {
  if (paused) await sleep(500);
  const r = await fetch(url, { headers: ctx.headers });
  if (r.status === 429 && tries < 3) {
    if (!paused) { paused = true; autoPaused = true; }
    await sleep(Math.min(60, Number(r.headers.get('retry-after')) || 10) * 1000);
    return api(url, tries + 1);
  }
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

async function artifactUrl(recordingId, kind) {
  const a = await api(`${ctx.listUrl}/${encodeURIComponent(recordingId)}/artifacts?contents_list=${kind}`);
  const x = (a.artifacts || []).find((y) => y.contents === kind && y.url);
  return x ? x.url : null;
}

// ---------- who spoke ----------

const words = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 3);

/** Class display names rarely match Blackboard's exactly: require 2 shared words (or all, if fewer). */
function samePerson(username, staffName) {
  const a = words(username), b = new Set(words(staffName));
  const hits = a.filter((w) => b.has(w)).length;
  return hits >= 2 || (hits >= 1 && hits === a.length);
}

/** Staff member who spoke the most in a recording, or null. Timeline counts are cached per recording. */
async function mainSpeaker(recordingId, staff) {
  const key = `spk:${recordingId}`;
  let { [key]: counts } = await chrome.storage.local.get(key);
  if (!counts) {
    const url = await artifactUrl(recordingId, 'timeline');
    if (!url) return null;
    // The timeline lives on a CDN without CORS for this origin; the worker fetches it.
    const r = await chrome.runtime.sendMessage({ type: 'CORVUS_TIMELINE', url }).catch(() => null);
    if (!r || !r.ok) return null;
    counts = r.counts;
    await chrome.storage.local.set({ [key]: counts });
  }
  let best = null;
  for (const person of staff) {
    const score = Object.entries(counts).reduce((sum, [u, n]) => sum + (samePerson(u, person.name) ? n : 0), 0);
    if (score > 0 && (!best || score > best.score)) best = { ...person, score };
  }
  return best;
}

// ---------- plan ----------

/**
 * What would be downloaded, without downloading anything.
 * Week 1 is the week of the earliest recording, persisted per course so later downloads keep
 * the same numbering even after old recordings expire from Class.
 */
async function makePlan(base, staff = []) {
  const { slug, pad2, NAMES: N } = globalThis.CorvusLib;
  const z = zoneInfo();
  const data = await api(ctx.listUrl);
  const available = (data.recordings || []).filter((r) => r.status === 'AVAILABLE');
  const recs = available.filter((r) => (r.duration || 0) >= MIN_SECONDS).sort((a, b) => Date.parse(a.when) - Date.parse(b.when));

  const key = `weekStart:${base}`;
  let { [key]: weekStart } = await chrome.storage.local.get(key);
  if (recs.length) {
    const first = mondayOf(Date.parse(recs[0].when));
    if (!weekStart || first < weekStart) weekStart = first;
  }

  // A named zone is already separated by Class; only the default zone needs speaker detection.
  const zoneFolder = z.explicit ? slug(z.zone, N.lecture) : N.lecture;
  const split = !z.explicit && staff.some((p) => p.role !== 'instructor');
  const FOLDER = { instructor: N.lecture, assistant: N.support, tutor: N.tutoring };
  const KIND = { instructor: 'lecture', assistant: 'support_session', tutor: 'tutoring' };

  const perWeek = {};
  const items = [];
  const report = (done) => { if (split) chrome.runtime.sendMessage({ type: 'CORVUS_PLAN_PROGRESS', done, total: recs.length }).catch(() => {}); };
  report(0);
  for (const r of recs) {
    const ts = Date.parse(r.when);
    const week = Math.floor((mondayOf(ts) - weekStart) / (7 * DAY)) + 1;
    let folder = zoneFolder, kind = 'lecture', role = '', speaker = '';
    if (split) {
      // Capped at 30 s per recording so one slow timeline cannot stall the preview.
      let who = null;
      try { who = await Promise.race([mainSpeaker(r.recordingId, staff), sleep(30000).then(() => null)]); } catch { /* no timeline */ }
      if (who && FOLDER[who.role]) { role = who.role; speaker = who.name; folder = FOLDER[who.role]; kind = KIND[who.role]; }
      else { folder = N.unclassified; kind = 'unclassified'; }
    }
    const slot = `${week}:${folder}`;
    perWeek[slot] = (perWeek[slot] || 0) + 1;
    report(items.length + 1);
    items.push({
      id: r.recordingId, ts, week, n: perWeek[slot], duration: Math.round(r.duration || 0), folder, kind, role, speaker,
      dir: `${base}/${N.week}-${pad2(week)}/${folder}-${perWeek[slot]}`
    });
  }
  return { zone: z.zone, folder: zoneFolder, split, items, skipped: available.length - recs.length, weekStart, key };
}

// ---------- messages from the popup ----------

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !msg) return false;
  if (msg.type === 'CORVUS_CLASS_INFO') {
    // Class can sit in hidden, empty iframes; only the visible Class screen answers.
    const text = (document.body && document.body.innerText) || '';
    const visible = window.innerWidth > 200 && window.innerHeight > 150;
    if (!visible || !/grabaciones|recordings|grava[çc][õo]es|clases enlazadas|linked classes|aulas vinculadas|pr[óo]ximamente|upcoming|pr[óo]ximas/i.test(text)) return false;
    const z = zoneInfo();
    sendResponse({ present: true, ready: !!ctx && !z.list, list: !!z.list, zone: z.zone || '' });
    return false;
  }
  if (!ctx) return false;
  if (msg.type === 'CORVUS_CLASS_PLAN') {
    makePlan(String(msg.base || ''), Array.isArray(msg.staff) ? msg.staff : [])
      .then((plan) => sendResponse({ ok: true, plan }), (e) => sendResponse({ ok: false, error: e.message }));
    return true;
  }
  if (msg.type === 'CORVUS_CLASS_DOWNLOAD') {
    if (running) { sendResponse({ ok: false, error: 'BUSY' }); return false; }
    sendResponse({ ok: true });
    downloadZone(msg);
    return false;
  }
  return false;
});

// ---------- download ----------

async function downloadZone({ base, staff, paused: wantPaused }) {
  const L = globalThis.CorvusLib;
  const { t, esc, md, localStamp, NAMES: N } = L;
  // Generous cap: a single screen-share video can take a long time.
  const send = (m, ms = 3600000) => Promise.race([
    chrome.runtime.sendMessage(m).catch((e) => ({ ok: false, error: e.message })),
    new Promise((r) => setTimeout(() => r({ ok: false, error: 'NO_RESPONSE' }), ms))
  ]);
  running = true; cancelled = false;
  paused = !!wantPaused; autoPaused = false;
  const ui = L.panel(t('recTitle', [zoneInfo().zone || 'Class']));
  ui.status(t('recReadingList'));

  let plan;
  try { plan = await makePlan(String(base), Array.isArray(staff) ? staff : []); }
  catch (e) { running = false; ui.error(t('errGeneric', [e.message])); ui.button(t('btnClose'), () => ui.close(), true); return; }

  ui.button(t('btnCancel'), () => {
    cancelled = true;
    send({ type: 'CORVUS_CANCEL' }, 3000);
    ui.clearButtons();
    ui.error(t('recCancelling'));
  });
  send({ type: 'CORVUS_RUN', on: true, what: t('runRecordings', [plan.zone]) }, 3000);
  await chrome.storage.local.set({ [plan.key]: plan.weekStart });

  const warnings = [];
  let current = 0, label = '';
  const onProgress = (m) => { if (m.type === 'CORVUS_PROGRESS' && m.total) ui.progress(current + m.received / m.total, plan.items.length, label); };
  chrome.runtime.onMessage.addListener(onProgress);

  let done = 0;
  let shownId = null;   // any saved file of this run: "Show in folder" opens its folder
  try {
    if (!plan.items.length) throw new Error(t('recNone'));
    for (let i = 0; i < plan.items.length && !cancelled; i++) {
      const p = plan.items[i];
      current = i;
      label = t('recItemLabel', [String(p.week), plan.zone, String(p.n), new Date(p.ts).toLocaleDateString()]);
      if (paused && i > 0) await sleep(1500);
      ui.status(t('recDownloading', [plan.zone]));
      ui.progress(i, plan.items.length, label);
      try {
        const video = await artifactUrl(p.id, 'shared_screen');
        if (cancelled) break;
        if (video) {
          const r = await send({ type: 'CORVUS_JOB', job: { kind: 'file', dir: p.dir, url: video, name: 'video.mp4', progress: true, retryServer: true } });
          if ((!r || !r.ok) && !cancelled) warnings.push(t('warnVideo', [label, L.errText(r && r.error)]));
        } else warnings.push(t('warnNoVideo', [label]));
        if (cancelled) break;

        const transcript = await artifactUrl(p.id, 'audio_transcript');
        if (transcript) {
          const r = await send({ type: 'CORVUS_JOB', job: { kind: 'file', dir: p.dir, url: transcript, rename: N.transcript } });
          if (!r || !r.ok) warnings.push(t('warnTranscript', [label, L.errText(r && r.error)]));
        } else warnings.push(t('warnNoTranscript', [label]));

        const saved = await send({ type: 'CORVUS_JOB', job: { kind: 'text', path: `${p.dir}/${N.recordingFile}`, text: md({
          type: 'recording', kind: p.kind, zone: plan.zone, speaker: p.speaker, number: p.n, week: p.week,
          date: localStamp(p.ts), duration_seconds: p.duration, source: { platform: 'class', recording_id: p.id }
        }) } });
        if (saved && saved.ok && Number.isInteger(saved.id)) shownId = saved.id;
        done++;
      } catch (e) { warnings.push(`${label}: ${e.message}`); }
    }

    if (cancelled) ui.error(t('recCancelled', [String(done), String(plan.items.length)]));
    else {
      ui.progress(plan.items.length, plan.items.length, '');
      ui.ok(t('recDone', [plan.zone, base]));
    }
    ui.html(
      `<details><summary>${esc(t('recDownloadedCount', [String(done)]))}</summary><ul>${plan.items.map((p) =>
        `<li>${esc(t('recListItem', [String(p.week), `${p.folder}-${p.n}`, new Date(p.ts).toLocaleDateString()]))}${p.speaker ? ' · ' + esc(p.speaker) : ''}</li>`).join('')}</ul></details>` +
      (autoPaused ? `<p>${esc(t('recAutoPaused'))}</p>` : '') +
      (warnings.length ? `<details class="warn"><summary>${esc(t('repWarnings', [String(warnings.length)]))}</summary><ul>${warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></details>` : '') +
      L.stepsBox('info', t('moreRecordingsTitle'), [
        [t('moreRecordingsStep1')],
        [t('moreRecordingsStep2')],
        [t('stepPressIcon'), t('stepPressIconHint')]
      ], t('moreRecordingsHint'))
    );
  } catch (e) {
    ui.error(t('errGeneric', [e.message || String(e)]));
  } finally {
    chrome.runtime.onMessage.removeListener(onProgress);
    running = false;
    send({ type: 'CORVUS_RUN', on: false }, 3000);
    ui.clearButtons();
    if (shownId != null) ui.button(t('btnShowFolder'), () => send({ type: 'CORVUS_SHOW', downloadId: shownId }, 3000));
    ui.button(t('btnClose'), () => ui.close(), true);
  }
}
