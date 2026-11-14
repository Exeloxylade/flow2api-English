/* Installed only in a Flow tab's MAIN world. Session values never leave that page. */
async function installFlowSession(recover = false) {
  if (location.origin !== 'https://flow.google.com') return null;
  if (!window.__flowConnectorPageSession || window.__flowConnectorPageSession.version !== 1) {
    let cached = null, refreshedAt = 0, refreshTask = null, liveSignature = '', rejectedSignature = '';
    const selector = () => {
      const url = new URL(location.href);
      return url.searchParams.get('authuser') ?? url.pathname.match(/^\/u\/(\d+)(?:\/|$)/)?.[1] ?? '';
    };
    const parseBootstrap = html => {
      const match = /\bWIZ_global_data\s*=\s*/.exec(html);
      if (!match) return {};
      const start = html.indexOf('{', match.index + match[0].length);
      if (start < 0) return {};
      let depth = 0, quoted = false, escaped = false;
      for (let i = start; i < html.length; i++) {
        const c = html[i];
        if (quoted) { if (escaped) escaped = false; else if (c === '\\') escaped = true; else if (c === '"') quoted = false; }
        else if (c === '"') quoted = true;
        else if (c === '{') depth++;
        else if (c === '}' && --depth === 0) { try { return JSON.parse(html.slice(start, i + 1)); } catch { return {}; } }
      }
      return {};
    };
    const context = (wiz, html) => ({
      email: String(wiz?.oPEP7c || '').trim().toLowerCase(),
      bl: String(wiz?.cfb2h || html.match(/boq_labs-ai-sandbox-frontend_[A-Za-z0-9_.-]+/)?.[0] || ''),
      sid: String(wiz?.FdrFJe || ''), xsrf: String(wiz?.SNlM0e || ''), selector: selector()
    });
    const complete = value => !!(value?.email && value.bl && value.sid && value.xsrf);
    const read = async (allowRefresh = false, force = false) => {
      if (location.origin !== 'https://flow.google.com') { cached = null; return null; }
      const html = document.documentElement?.innerHTML || '';
      const live = context(window.WIZ_global_data || {}, html);
      if (cached && (cached.selector !== selector() || (live.email && live.email !== cached.email))) cached = null;
      if (!force && complete(live) && JSON.stringify(live) !== rejectedSignature) {
        const signature = JSON.stringify(live);
        // Keep a renewed in-page context when the SPA still exposes its old bootstrap.
        if (!cached || signature !== liveSignature) { cached = live; refreshedAt = Date.now(); liveSignature = signature; }
        return cached;
      }
      // The SPA may discard bootstrap globals without signing the user out. Keep
      // the account-bound in-page context, and renew it from the same studio URL.
      if (allowRefresh && (force || !cached || Date.now() - refreshedAt > 60000)) {
        if (!refreshTask) refreshTask = (async () => {
          const url = new URL(location.href);
          const requestedSelector = selector();
          if (!/^\/(?:u\/\d+\/)?(?:projects|project\/[a-f0-9-]{36})(?:\/|$)/i.test(url.pathname)) return null;
          const response = await fetch(url.href, { credentials: 'include', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000) });
          if (!response.ok) return null;
          if (response.url && new URL(response.url).origin !== location.origin) { cached = null; return null; }
          const freshHTML = await response.text();
          if (requestedSelector !== selector()) return null;
          const fresh = context(parseBootstrap(freshHTML), freshHTML);
          if (!complete(fresh)) return null;
          if (live.email && fresh.email !== live.email) { cached = null; return null; }
          cached = fresh; refreshedAt = Date.now(); return fresh;
        })().catch(() => null).finally(() => { refreshTask = null; });
        const fresh = await refreshTask;
        if (fresh) return fresh;
        // A failed refresh must not silently reuse an explicitly invalidated context.
        if (force) return null;
      }
      return complete(cached) ? cached : null;
    };
    Object.defineProperty(window, '__flowConnectorPageSession', { configurable: true, value: { version: 1, read, clear: () => { rejectedSignature = JSON.stringify(context(window.WIZ_global_data || {}, document.documentElement?.innerHTML || '')); cached = null; refreshedAt = 0; } } });
  }
  const data = await window.__flowConnectorPageSession.read(recover);
  const wiz = window.WIZ_global_data || {};
  const prefix = location.pathname.match(/^\/u\/\d+/)?.[0] || '';
  const project = [...document.querySelectorAll('a[href]')].map(a => {
    try { return new URL(a.href, location.href); } catch { return null; }
  }).find(url => url?.origin === location.origin && new RegExp('^' + prefix + '/project/[a-f0-9-]{36}$', 'i').test(url.pathname));
  return { email: data?.email || String(wiz.oPEP7c || '').trim().toLowerCase(), href: location.href, projectHref: project?.href,
    studio: !!(data && /^\/(?:u\/\d+\/)?(?:projects|project\/[a-f0-9-]{36})(?:\/|$)/i.test(location.pathname)) };
}
