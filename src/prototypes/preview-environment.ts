// A preview-only cookie jar. No browser cookies, credentials, disk or network.
// A data: document has no origin/path: names share one page-local namespace.
export const previewCookieBootstrap = String.raw`(()=>{
  const jar = new Map();
  Object.defineProperty(document, 'cookie', {
    configurable: false,
    get() {
      const now = Date.now();
      for (const [name, entry] of jar) if (entry.expires <= now) jar.delete(name);
      return Array.from(jar, ([name, entry]) => name + '=' + entry.value).join('; ');
    },
    set(input) {
      const parts = String(input).split(';');
      const pair = parts.shift();
      const equal = pair.indexOf('=');
      if (equal < 1 || pair.length > 4096) return;
      const name = pair.slice(0, equal).trim(), value = pair.slice(equal + 1).trim();
      if (!name) return;
      let expires = Infinity, maxAge;
      for (const part of parts) {
        const equal = part.indexOf('=');
        if (equal < 0) continue;
        const key = part.slice(0, equal).trim().toLowerCase();
        const value = part.slice(equal + 1).trim();
        if (key === 'expires') { const date = Date.parse(value); if (Number.isFinite(date)) expires = date; }
        if (key === 'max-age' && /^-?\d+$/.test(value)) maxAge = Number(value);
      }
      if (maxAge !== undefined) expires = Date.now() + maxAge * 1000;
      if (expires <= Date.now()) jar.delete(name);
      else if (jar.has(name) || jar.size < 100) jar.set(name, {value, expires});
    }
  });
})();`;

// Runtime messages are untrusted display-only text, never an instruction or IPC.
export const previewRuntimeBootstrap = String.raw`(()=>{
  const report = message => {
    let marker = document.getElementById('produck-runtime-issue');
    if (!marker) { marker = document.createElement('meta'); marker.id = 'produck-runtime-issue'; document.head.appendChild(marker); }
    marker.setAttribute('content', String(message).slice(0, 2000));
  };
  window.addEventListener('error', event => { if (event.message) report(event.message); });
  window.addEventListener('unhandledrejection', event => report(event.reason));
  window.addEventListener('produck-runtime-note', event => report(event.detail));
})();`;
