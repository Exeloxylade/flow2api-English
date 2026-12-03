/* Page-session helpers for Flow Account Connector.
 * Never defines properties on window, mutates the page DOM, or executes page HTML.
 * Read-only probes run in MAIN world; optional same-origin recovery fetches run in ISOLATED world.
 */

function readFlowPageState() {
  if (location.origin !== 'https://flow.google.com') return null;
  const parseBootstrap = text => {
    const match = /\bWIZ_global_data\s*=\s*/.exec(text);
    if (!match) return {};
    const start = text.indexOf('{', match.index + match[0].length);
    if (start < 0) return {};
    let depth = 0, quoted = false, escaped = false;
    for (let i = start; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (escaped) escaped = false;
        else if (c === '\\') escaped = true;
        else if (c === '"') quoted = false;
      } else if (c === '"') {
        quoted = true;
      } else if (c === '{') {
        depth++;
      } else if (c === '}' && --depth === 0) {
        try { return JSON.parse(text.slice(start, i + 1)); } catch { return {}; }
      }
    }
    return {};
  };

  const url = new URL(location.href);
  const selector = url.searchParams.get('authuser') ?? url.pathname.match(/^\/u\/(\d+)(?:\/|$)/)?.[1] ?? '';
  const wiz = window.WIZ_global_data || {};
  let scriptWiz = {};
  let blFromScript = '';
  if (!wiz.oPEP7c || !wiz.cfb2h || !wiz.FdrFJe || !wiz.SNlM0e || !wiz.Im6cmf) {
    const scripts = document.scripts ? Array.from(document.scripts) : [];
    for (const s of scripts) {
      if (s.src) continue;
      const txt = s.textContent || '';
      if (!blFromScript) blFromScript = txt.match(/boq_labs-ai-sandbox-frontend_[A-Za-z0-9_.-]+/)?.[0] || '';
      if (txt.includes('WIZ_global_data')) {
        const parsed = parseBootstrap(txt);
        if (parsed && typeof parsed === 'object') {
          scriptWiz = { ...scriptWiz, ...parsed };
          if (scriptWiz.oPEP7c && scriptWiz.FdrFJe && scriptWiz.SNlM0e) break;
        }
      }
    }
  }

  const email = String(wiz.oPEP7c || scriptWiz.oPEP7c || '').trim().toLowerCase();
  const bl = String(wiz.cfb2h || scriptWiz.cfb2h || blFromScript || '');
  const sid = String(wiz.FdrFJe || scriptWiz.FdrFJe || '');
  const xsrf = String(wiz.SNlM0e || scriptWiz.SNlM0e || '');
  const rawIm = String(wiz.Im6cmf || scriptWiz.Im6cmf || '');
  const im = /^\/(?:u\/\d+\/)?_\/AiSandboxAngularFrontend$/.test(rawIm) ? rawIm : '';
  const hasSession = !!(email && bl && sid && xsrf);
  const studioPath = /^\/(?:u\/\d+\/)?(?:projects|project\/[a-f0-9-]{36})(?:\/|$)/i.test(url.pathname);
  const prefix = url.pathname.match(/^\/u\/\d+/)?.[0] || '';
  const project = !/\/project\/[a-f0-9-]{36}$/i.test(url.pathname) && document.querySelectorAll
    ? [...document.querySelectorAll('a[href]')].map(a => {
        try { return new URL(a.href, location.href); } catch { return null; }
      }).find(u => u?.origin === location.origin && new RegExp('^' + prefix + '/project/[a-f0-9-]{36}$', 'i').test(u.pathname))
    : undefined;

  return {
    email,
    href: location.href,
    projectHref: project?.href,
    selector,
    studioPath,
    hasSession,
    studio: !!(hasSession && studioPath),
    im
  };
}

/* Self-contained ISOLATED-world metadata recovery; never modifies MAIN window or returns secrets. */
async function recoverFlowPageMetadata(expectedEmail = '') {
  if (location.origin !== 'https://flow.google.com') return null;
  const parseBootstrap = html => {
    const match = /\bWIZ_global_data\s*=\s*/.exec(html);
    if (!match) return {};
    const start = html.indexOf('{', match.index + match[0].length);
    if (start < 0) return {};
    let depth = 0, quoted = false, escaped = false;
    for (let i = start; i < html.length; i++) {
      const c = html[i];
      if (quoted) {
        if (escaped) escaped = false;
        else if (c === '\\') escaped = true;
        else if (c === '"') quoted = false;
      } else if (c === '"') {
        quoted = true;
      } else if (c === '{') {
        depth++;
      } else if (c === '}' && --depth === 0) {
        try { return JSON.parse(html.slice(start, i + 1)); } catch { return {}; }
      }
    }
    return {};
  };

  try {
    const url = new URL(location.href);
    const requestedSelector = url.searchParams.get('authuser') ?? url.pathname.match(/^\/u\/(\d+)(?:\/|$)/)?.[1] ?? '';
    if (!/^\/(?:u\/\d+\/)?(?:projects|project\/[a-f0-9-]{36})(?:\/|$)/i.test(url.pathname)) return null;
    const response = await fetch(url.href, {
      credentials: 'include',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) return null;
    if (response.url && new URL(response.url).origin !== location.origin) return null;
    const html = await response.text();
    const currentUrl = new URL(location.href);
    const currentSelector = currentUrl.searchParams.get('authuser') ?? currentUrl.pathname.match(/^\/u\/(\d+)(?:\/|$)/)?.[1] ?? '';
    if (currentSelector !== requestedSelector) return null;
    const wiz = parseBootstrap(html);
    const email = String(wiz?.oPEP7c || '').trim().toLowerCase();
    const bl = String(wiz?.cfb2h || html.match(/boq_labs-ai-sandbox-frontend_[A-Za-z0-9_.-]+/)?.[0] || '');
    const sid = String(wiz?.FdrFJe || '');
    const xsrf = String(wiz?.SNlM0e || '');
    if (!email || !bl || !sid || !xsrf) return null;
    if (expectedEmail && email !== String(expectedEmail).trim().toLowerCase()) return null;
    return { email, selector: currentSelector, href: location.href, studio: true, recovered: true };
  } catch {
    return null;
  }
}
