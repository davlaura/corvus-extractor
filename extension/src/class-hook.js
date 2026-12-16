/**
 * Runs in Class's own page context (MAIN world), at document_start.
 *
 * Class's recordings API needs the user-identity headers that the Class app itself sends.
 * We cannot read them from an isolated content script, so this hook watches the page's own
 * XHR/fetch calls, and when one targets /schools/<id>/class/<id> it reports the class ids and
 * those two headers to class-recordings.js via window.postMessage.
 *
 * It never modifies a request and never sends data anywhere else.
 */
(() => {
  const CLASS_PATH = /\/schools\/([^/]+)\/class\/([^/?#]+)/;
  const KEEP = ['user_uuid', 'x-class-user-uuid'];

  function report(url, headers) {
    let u;
    try { u = new URL(String(url), location.href); } catch { return; }
    const m = u.pathname.match(CLASS_PATH);
    if (!m || u.protocol !== 'https:') return;
    window.postMessage({
      source: 'corvus-hook',
      type: 'CAPTURE',
      data: { listUrl: `${u.origin}/recording/v1/schools/${m[1]}/class/${m[2]}/recordings`, schoolId: m[1], classId: m[2], headers }
    }, location.origin);
  }

  // Class currently uses XHR for its API calls.
  const XHR = XMLHttpRequest.prototype;
  const { open, setRequestHeader, send } = XHR;
  XHR.open = function (method, url) {
    this.__corvus = { url: String(url), headers: {} };
    return open.apply(this, arguments);
  };
  XHR.setRequestHeader = function (k, v) {
    if (this.__corvus && KEEP.includes(String(k).toLowerCase())) this.__corvus.headers[k] = v;
    return setRequestHeader.apply(this, arguments);
  };
  XHR.send = function () {
    if (this.__corvus) report(this.__corvus.url, this.__corvus.headers);
    return send.apply(this, arguments);
  };

  // fetch is covered too, in case Class migrates.
  const origFetch = window.fetch;
  window.fetch = function (input, init) {
    try {
      const url = typeof input === 'string' ? input : (input instanceof URL ? input.href : input.url);
      const h = new Headers((init && init.headers) || (input instanceof Request ? input.headers : undefined));
      const headers = {};
      h.forEach((v, k) => { if (KEEP.includes(k)) headers[k] = v; });
      report(url, headers);
    } catch { /* never break the host page */ }
    return origFetch.apply(this, arguments);
  };
})();
