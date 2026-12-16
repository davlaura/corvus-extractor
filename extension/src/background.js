/**
 * Service worker: performs every file write through chrome.downloads.
 *
 * Why downloads instead of fetch + Blob: Blackboard and Class serve files from CDNs that
 * block cross-origin reads (CORS), and extensions cannot write to disk directly. A normal
 * browser download carries the user's session, bypasses CORS and lands in the Downloads
 * folder under the course directory.
 *
 * Every run downloads everything and overwrites: an extension cannot read the filesystem, so
 * it cannot tell reliably whether an earlier copy is still on disk.
 */

const pending = new Map();   // downloadId → resolver, settled by onChanged
const active = new Map();    // "tabId:frameId" → downloadId in flight (lets Cancel stop it)
const wanted = new Map();    // source url → target spec consumed by onDeterminingFilename

const MIME_EXT = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'application/zip': 'zip', 'video/mp4': 'mp4' };
const IMAGE_EXT = { 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/jpeg': 'jpg' };
const TEXT_EXT = { 'text/vtt': 'vtt', 'text/plain': 'txt', 'application/json': 'json' };
const FILE_FALLBACK = 'file';

const senderKey = (sender) => `${sender && sender.tab ? sender.tab.id : 0}:${(sender && sender.frameId) || 0}`;
const baseName = (p) => String(p || '').split(/[\\/]/).pop();
const extOf = (name) => (baseName(name).match(/\.([a-z0-9]{1,6})$/i) || [])[1];

/** Server-provided names are untrusted: strip separators, control and reserved characters. */
const clean = (n) => {
  const x = String(n || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^[. ]+|[. ]+$/g, '').slice(0, 120);
  return x || FILE_FALLBACK;
};

/** A relative path we built ourselves: no empty, "." or ".." segments, no drive letters. */
const isSafePath = (p) => typeof p === 'string' && p.length < 400 && !/^[\\/]|:/.test(p)
  && p.split('/').every((seg) => seg && seg !== '.' && seg !== '..' && !/[\\*?"<>|\u0000-\u001f]/.test(seg));

/** File name relative to its page folder: "photo.png" or "extras/photo.png". */
const relName = (p, extrasDir) => {
  const parts = String(p || '').split(/[\\/]/);
  return parts.at(-2) === extrasDir ? `${extrasDir}/${parts.at(-1)}` : parts.at(-1);
};

// ---------- download plumbing ----------

chrome.downloads.onChanged.addListener((d) => {
  if (!d.state) return;
  const settle = pending.get(d.id);
  if (!settle) return;
  if (d.state.current === 'complete') { pending.delete(d.id); settle({ ok: true, id: d.id }); }
  if (d.state.current === 'interrupted') { pending.delete(d.id); settle({ ok: false, id: d.id, error: (d.error && d.error.current) || 'INTERRUPTED' }); }
});

// While this listener exists Chrome ignores the `filename` passed to download(), so every
// download we start must be named here — including ones whose real extension is only known
// now (from the response's MIME type or server file name).
chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  const w = wanted.get(item.url);
  if (!w) { suggest(); return; }
  let filename = w.path;
  if (w.photo) filename = `${w.photo}.${IMAGE_EXT[item.mime] || 'jpg'}`;
  if (w.dir && w.rename) {
    filename = `${w.dir}/${w.rename}.${extOf(item.filename) || TEXT_EXT[item.mime] || 'txt'}`;
  } else if (w.dir) {
    const dir = w.extrasDir && /^image\//.test(item.mime || '') ? `${w.dir}/${w.extrasDir}` : w.dir;
    let n = clean(w.name || baseName(item.filename));
    if (!/\.[a-z0-9]{1,6}$/i.test(n)) {
      const ext = extOf(item.filename) || MIME_EXT[(item.mime || '').split(';')[0]];
      if (ext) n += `.${ext}`;
    }
    filename = `${dir}/${n}`;
  }
  suggest({ filename, conflictAction: 'overwrite' });
});

/**
 * Starts a download and resolves when it completes or fails.
 * `watch` streams byte progress to a frame; `owner` registers it for cancellation.
 */
function download(url, target, watch, owner) {
  return new Promise(async (resolve) => {
    let timer = null;
    wanted.set(url, target);
    let id;
    try { id = await chrome.downloads.download({ url, conflictAction: 'overwrite', saveAs: false }); }
    catch (e) { wanted.delete(url); resolve({ ok: false, error: e.message }); return; }
    if (owner) active.set(owner, id);
    if (watch) {
      timer = setInterval(async () => {
        const [it] = await chrome.downloads.search({ id });
        if (it && it.totalBytes > 0) {
          chrome.tabs.sendMessage(watch.tabId, { type: 'CORVUS_PROGRESS', received: it.bytesReceived, total: it.totalBytes }, { frameId: watch.frameId }).catch(() => {});
        }
      }, 1000);
    }
    pending.set(id, (r) => { if (timer) clearInterval(timer); if (owner) active.delete(owner); wanted.delete(url); resolve(r); });
    // Small files can finish before the listener above is registered.
    const [it] = await chrome.downloads.search({ id });
    if (it && pending.has(id) && (it.state === 'complete' || it.state === 'interrupted')) {
      const settle = pending.get(id);
      pending.delete(id);
      settle(it.state === 'complete' ? { ok: true, id } : { ok: false, id, error: it.error || 'INTERRUPTED' });
    }
  });
}

const info = async (id) => (await chrome.downloads.search({ id }))[0] || {};
const discard = async (id) => { try { await chrome.downloads.removeFile(id); } catch {} try { await chrome.downloads.erase({ id }); } catch {} };

/**
 * Opens a page in a background tab and waits for it to load a PDF.
 * Needed for syllabus viewers: the link is an HTML viewer that fetches the PDF itself.
 */
function sniffPdf(url, ms = 15000) {
  return new Promise(async (resolve) => {
    if (!chrome.webRequest || !(await chrome.permissions.contains({ origins: ['https://*/*'] }))) { resolve(null); return; }
    let tab, timer;
    const finish = (found) => {
      clearTimeout(timer);
      try { chrome.webRequest.onHeadersReceived.removeListener(listener); } catch {}
      if (tab) chrome.tabs.remove(tab.id).catch(() => {});
      resolve(found);
    };
    const listener = (d) => {
      if (!tab || d.tabId !== tab.id) return;
      const h = Object.fromEntries((d.responseHeaders || []).map((x) => [x.name.toLowerCase(), x.value || '']));
      if ((h['content-type'] || '').toLowerCase().includes('application/pdf') || /\.pdf(\b|$)/i.test(h['content-disposition'] || '')) finish(d.url);
    };
    chrome.webRequest.onHeadersReceived.addListener(listener, { urls: ['<all_urls>'] }, ['responseHeaders']);
    try { tab = await chrome.tabs.create({ url, active: false }); } catch { finish(null); return; }
    timer = setTimeout(() => finish(null), ms);
  });
}

// ---------- jobs ----------

async function runText(job) {
  // Markdown is generated in the page; a data: URL lets the downloads API save it.
  return download('data:text/markdown;charset=utf-8,' + encodeURIComponent(job.text), { path: job.path });
}

async function runPhoto(job) {
  // Blackboard exposes several avatar URLs; some return an HTML placeholder, so try each.
  let last = 'NO_PHOTO_URL';
  for (const u of job.urls) {
    const r = await download(u, { photo: `${job.dir}/${job.photoName}` });
    if (!r.ok) { last = r.error; continue; }
    const it = await info(r.id);
    if (/^image\//.test(it.mime || '')) return { ok: true, id: r.id };
    await discard(r.id);
    last = `NOT_AN_IMAGE (${it.mime || '?'})`;
  }
  return { ok: false, error: last };
}

async function runFile(job, sender) {
  const watch = job.progress && sender && sender.tab ? { tabId: sender.tab.id, frameId: sender.frameId || 0 } : null;
  const target = { dir: job.dir, name: job.name, rename: job.rename, extrasDir: job.extrasDir };
  let r = await download(job.url, target, watch, senderKey(sender));
  // SERVER_* errors are usually rate limiting: back off and retry twice, then tell the caller to slow down.
  for (let i = 0; !r.ok && job.retryServer && /SERVER/i.test(r.error || '') && i < 2; i++) {
    await new Promise((res) => setTimeout(res, 10000));
    r = await download(job.url, target, watch, senderKey(sender));
    r.slowDown = true;
  }
  if (!r.ok) return r;
  const it = await info(r.id);
  // An HTML response where a file was expected is a login/error page, not content.
  if (/text\/html/.test(it.mime || '') && !/\.html?$/i.test(job.name || '') && !job.rename) { await discard(r.id); return { ok: false, error: 'HTML_INSTEAD_OF_FILE' }; }
  if (job.light && /^image\//.test(it.mime || '')) { await discard(r.id); return { ok: false, skippedLight: true }; }
  return { ok: true, id: r.id, name: relName(it.filename, job.extrasDir), mime: it.mime || '', slowDown: !!r.slowDown };
}

/**
 * Web links: some point straight at a file, some at a viewer page that loads a PDF
 * (the syllabus), and the rest are real web pages that stay as links.
 */
async function runLink(job) {
  const r = await download(job.url, { dir: job.dir, name: '' });
  if (r.ok) {
    const it = await info(r.id);
    if (!/text\/html/.test(it.mime || '')) return { ok: true, id: r.id, name: baseName(it.filename) };
    await discard(r.id);
  }
  const pdf = await sniffPdf(job.url);
  if (pdf) {
    const r2 = await download(pdf, { dir: job.dir, name: `${job.title}.pdf` });
    if (r2.ok) return { ok: true, id: r2.id, name: baseName((await info(r2.id)).filename) };
  }
  return { ok: false, webPage: true };
}

// ---------- message validation ----------

const isHttps = (u) => { try { return new URL(u).protocol === 'https:'; } catch { return false; } };

/** Rejects malformed jobs before they touch the downloads API. */
function validJob(job) {
  if (!job || typeof job !== 'object') return false;
  switch (job.kind) {
    case 'text': return isSafePath(job.path) && typeof job.text === 'string';
    case 'photo': return isSafePath(job.dir) && Array.isArray(job.urls) && job.urls.every(isHttps) && typeof job.photoName === 'string';
    case 'file': return isSafePath(job.dir) && isHttps(job.url);
    case 'link': return isSafePath(job.dir) && isHttps(job.url) && typeof job.title === 'string';
    default: return false;
  }
}

function runJob(job, sender) {
  if (!validJob(job)) return Promise.resolve({ ok: false, error: 'INVALID_JOB' });
  if (job.kind === 'text') return runText(job);
  if (job.kind === 'photo') return runPhoto(job);
  if (job.kind === 'file') return runFile(job, sender);
  return runLink(job);
}

/** Counts how often each participant appears in a Class timeline (who spoke the most). */
async function timelineCounts(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(25000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const counts = {};
  for (const e of (await r.json()).timeline || []) for (const u of e.users || []) if (u.username) counts[u.username] = (counts[u.username] || 0) + 1;
  return counts;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // Only our own scripts may drive the worker (web pages cannot reach runtime.sendMessage
  // without externally_connectable, but we check anyway).
  if (sender.id !== chrome.runtime.id || !msg || typeof msg.type !== 'string') return false;

  switch (msg.type) {
    case 'CORVUS_JOB':
      runJob(msg.job, sender).then(sendResponse, (e) => sendResponse({ ok: false, error: e.message }));
      return true;
    case 'CORVUS_TIMELINE':
      if (!isHttps(msg.url)) { sendResponse({ ok: false, error: 'INVALID_URL' }); return false; }
      timelineCounts(msg.url).then((counts) => sendResponse({ ok: true, counts }), (e) => sendResponse({ ok: false, error: e.message }));
      return true;
    case 'CORVUS_CANCEL': {
      const id = active.get(senderKey(sender));
      if (id != null) chrome.downloads.cancel(id).catch(() => {});
      return false;
    }
    case 'CORVUS_RUN': {
      // Persisted so a reopened popup knows a download is still running in some tab.
      const tabId = sender.tab ? sender.tab.id : 0;
      const op = msg.on ? chrome.storage.local.set({ running: { tabId, what: String(msg.what || '').slice(0, 200), since: Date.now() } }) : chrome.storage.local.remove('running');
      op.then(() => sendResponse({ ok: true }));
      return true;
    }
    case 'CORVUS_SHOW':
      if (Number.isInteger(msg.downloadId)) chrome.downloads.show(msg.downloadId);
      return false;
    case 'CORVUS_HISTORY': {
      // Small course registry: lets the recordings popup find the course folder when Class is
      // opened outside the Blackboard course page (no course id in the tab URL).
      const e = msg.entry || {};
      const entry = { base: String(e.base || ''), name: String(e.name || ''), code: String(e.code || ''), cid: String(e.cid || ''), date: String(e.date || '') };
      if (!isSafePath(entry.base)) { sendResponse({ ok: false }); return false; }
      chrome.storage.local.get('history').then(({ history = [] }) => {
        const next = [entry, ...history.filter((x) => x.base !== entry.base)].slice(0, 100);
        chrome.storage.local.set({ history: next }).then(() => sendResponse({ ok: true }));
      });
      return true;
    }
    default:
      return false;
  }
});

// Closing the tab that was downloading releases the "download in progress" lock.
chrome.tabs.onRemoved.addListener(async (tabId) => {
  const { running } = await chrome.storage.local.get('running');
  if (running && running.tabId === tabId) chrome.storage.local.remove('running');
});
