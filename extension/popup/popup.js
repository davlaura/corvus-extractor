/**
 * Toolbar popup. Decides what the active tab is and offers the matching action:
 *   1. a download already running      → status + "release" escape hatch
 *   2. Class recordings on screen      → preview of the zone's recordings + Download
 *   3. a Blackboard course page        → course card + Download
 *   4. anything else                   → "open a course"
 * The work itself runs in the page (injected scripts) so it survives the popup closing.
 */
const { t, esc } = globalThis.CorvusLib;
const $ = (id) => document.getElementById(id);
const COURSE_URL = /\/courses\/(_\d+_\d+)|course_id=(_\d+_\d+)/;
const show = (html) => { $('main').innerHTML = html; };
const shortDate = (ts) => new Date(ts).toLocaleDateString();
const hours = (s) => `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')} h`;
const checked = (id) => !!($(id) && $(id).checked);

/** Wires a "label ▸ / label ▾" toggle to a hidden block. */
function toggle(linkId, blockId, label) {
  const link = $(linkId), block = $(blockId);
  if (!link || !block) return;
  const paint = () => { link.textContent = `${label} ${block.hidden ? '▸' : '▾'}`; };
  link.onclick = () => { block.hidden = !block.hidden; paint(); };
  paint();
}

function alertCard(title, body, eyebrow = '') {
  show(`<div class="card alert">${eyebrow ? `<div class="eyebrow">${esc(eyebrow)}</div>` : ''}<div class="title">${esc(title)}</div><p class="note">${body}</p></div>`);
}

/**
 * Reads the course folder name and staff (name + role) from Blackboard in the page context,
 * where the user's session cookies apply. Staff roles drive the lecture/support split.
 */
async function courseInfo(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['src/lib.js'] });
  const [r] = await chrome.scripting.executeScript({
    target: { tabId },
    func: async () => {
      const L = globalThis.CorvusLib;
      const m = location.href.match(/\/courses\/(_\d+_\d+)/) || location.href.match(/course_id=(_\d+_\d+)/);
      if (!m) return null;
      const api = `${location.origin}/learn/api/public/v1`;
      const get = async (url) => { const res = await fetch(url, { credentials: 'include' }); return res.ok ? res.json() : null; };
      const c = await get(`${api}/courses/${m[1]}`);
      if (!c) return null;
      const code = String(c.courseId || '').split(/[-_\s]/)[0] || '';
      const { name } = L.splitModality(c.name || '');
      const roleNames = {};
      try { for (const x of ((await get(`${api}/courseRoles?limit=100`)) || {}).results || []) roleNames[x.roleId] = x.nameForCourses || ''; } catch { /* ids only */ }
      const staff = [];
      try {
        for (const x of ((await get(`${api}/courses/${m[1]}/users?expand=user&limit=100`)) || {}).results || []) {
          const role = L.roleOf(x.courseRoleId, roleNames[x.courseRoleId]);
          const u = x.user || {};
          const full = `${(u.name && u.name.given) || ''} ${(u.name && u.name.family) || ''}`.trim();
          if (role && full) staff.push({ name: full, role });
        }
      } catch { /* no staff: no split */ }
      return { base: L.slug(`${code} ${name}`, 'course'), name, staff };
    }
  });
  return r && r.result;
}

/** Optional-settings block shared by both cards. */
function optionsBlock({ light }) {
  const opt = (id, label, hint) => `<label class="opt"><input type="checkbox" id="${id}"> ${esc(label)}</label><p class="fine">${esc(hint)}</p>`;
  return (light ? opt('light', t('optLight'), t('optLightHint')) : '') + opt('paused', t('optPaused'), t('optPausedHint'));
}

// ---------- views ----------

function runningView(running) {
  show(`<div class="card alert"><div class="eyebrow">${esc(t('popRunningEyebrow'))}</div><div class="title">${esc(t('popRunningTitle', [running.what || '']))}</div>
    <p class="desc">${esc(t('popRunningHint'))}</p></div>
    <p class="muted">${esc(t('popStuck'))} <a id="free">${esc(t('popRelease'))}</a></p>`);
  $('free').onclick = async () => { await chrome.storage.local.remove('running'); location.reload(); };
}

async function recordingsView(tab, target) {
  show(`<p class="muted" id="pp-t">${esc(t('popClassifying'))}</p><div class="pbar"><i id="pp-b"></i></div>`);
  const onProgress = (m) => {
    if (m.type !== 'CORVUS_PLAN_PROGRESS') return;
    $('pp-t').textContent = t('popClassifyingCount', [String(m.done), String(m.total)]);
    $('pp-b').style.width = `${m.total ? Math.round((m.done / m.total) * 100) : 0}%`;
  };
  chrome.runtime.onMessage.addListener(onProgress);
  let res;
  try { res = await chrome.tabs.sendMessage(tab.id, { type: 'CORVUS_CLASS_PLAN', base: target.base, staff: target.staff || [] }); } catch (e) { res = { ok: false, error: e.message }; }
  chrome.runtime.onMessage.removeListener(onProgress);
  if (!res || !res.ok) { alertCard(t('popReadFailed'), esc(t('popReadFailedHint', [(res && res.error) || 'NO_RESPONSE']))); return; }

  const p = res.plan;
  const kindLabel = { lecture: t('kindLecture'), support_session: t('kindSupport'), tutoring: t('kindTutoring'), unclassified: t('kindUnclassified') };
  const summary = p.split
    ? ['lecture', 'support_session', 'tutoring', 'unclassified']
      .map((k) => { const n = p.items.filter((i) => i.kind === k).length; return n ? t(n === 1 ? `count_${k}_one` : `count_${k}_other`, [String(n)]) : ''; })
      .filter(Boolean).join(' · ')
    : '';
  const skippedNote = p.skipped ? `<p class="fine flush">${esc(t(p.skipped === 1 ? 'popSkippedOne' : 'popSkippedOther', [String(p.skipped)]))}</p>` : '';
  const rows = p.items.map((i) =>
    `<li><span>${esc(t('popWeekDate', [String(i.week), shortDate(i.ts)]))}${p.split ? ` · <b>${esc(kindLabel[i.kind])}</b>` : ''}</span><span>${hours(i.duration)}</span></li>`).join('');

  show(`<div class="card">
    <div class="eyebrow">${esc(t('popRecordingsOf'))}</div>
    <div class="title">${esc(p.zone)}</div>
    <p class="desc">${esc(target.name)}</p>
    <div class="divider"></div>
    ${p.items.length ? `
      <a id="recs" class="toggle"></a>${summary ? `<p class="desc">${esc(summary)}</p>` : ''}<ul class="list" id="reclist" hidden>${rows}</ul>
      <div class="divider"></div>
      <a id="more" class="toggle warn"></a><div id="details" hidden>${optionsBlock({})}${skippedNote}</div>
      <button id="go">${esc(t('btnDownload'))}</button>`
    : `<p class="note"><b>${esc(t('popNoRecordings'))}</b></p>${skippedNote}`}
  </div>`);
  toggle('recs', 'reclist', t(p.items.length === 1 ? 'popDetectedOne' : 'popDetectedOther', [String(p.items.length)]));
  toggle('more', 'details', t('popCustomize'));
  if ($('go')) $('go').onclick = async () => {
    await chrome.tabs.sendMessage(tab.id, { type: 'CORVUS_CLASS_DOWNLOAD', base: target.base, name: target.name, staff: target.staff || [], paused: checked('paused') });
    window.close();
  };
}

async function courseView(tab) {
  // Tab titles look like "<section> / <course>"; keep the course part.
  const title = (tab.title || '').split(' / ').pop().slice(0, 60);
  show(`<div class="card">
    <div class="eyebrow">${esc(t('popCourseDetected'))}</div>
    <div class="title">${esc(title)}</div>
    <p class="desc">${esc(t('popCourseIncludes'))}</p>
    <div class="divider"></div>
    <a id="more" class="toggle warn"></a>
    <div id="details" hidden>${optionsBlock({ light: true })}</div>
    <button id="go">${esc(t('btnDownload'))}</button>
  </div>`);
  toggle('more', 'details', t('popCustomize'));
  $('go').onclick = async () => {
    $('go').disabled = true;
    $('go').textContent = t('popStarting');
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['src/lib.js', 'src/blackboard-course.js'] });
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: (light, paused) => { window.corvusCourse({ light, paused }); },
        args: [checked('light'), checked('paused')]
      });
      window.close();
    } catch (e) { alertCard(t('popStartFailed'), esc(e.message || String(e))); }
  };
}

// ---------- entry ----------

(async () => {
  const { history = [], running } = await chrome.storage.local.get(['history', 'running']);

  // A run older than 12 h is assumed dead (e.g. browser closed mid-download).
  if (running && Date.now() - running.since < 12 * 3600e3) { runningView(running); return; }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  const m = (tab.url || '').match(COURSE_URL);
  const cid = m && (m[1] || m[2]);

  let cls = null;
  try { cls = await chrome.tabs.sendMessage(tab.id, { type: 'CORVUS_CLASS_INFO' }); } catch { /* no Class frame */ }

  if (cls && cls.present && (cls.ready || cls.list || !cid)) {
    if (cls.list) { alertCard(t('popPickZone'), esc(t('popPickZoneHint')), 'Class'); return; }
    if (!cls.ready && !cid) { alertCard(t('popLoading'), esc(t('popLoadingHint')), 'Class'); return; }
    let target = null;
    if (cid) { try { target = await courseInfo(tab.id); } catch { /* fall back to history */ } }
    if (!target && cid) target = history.find((h) => h.cid === cid) || null;
    if (!target && !cid && history.length) target = history[0];
    if (!target) { alertCard(t('popContentFirst'), esc(t('popContentFirstHint'))); return; }
    await recordingsView(tab, target);
    return;
  }

  if (cid) { await courseView(tab); return; }
  alertCard(t('popOpenCourse'), esc(t('popOpenCourseHint')));
})();
