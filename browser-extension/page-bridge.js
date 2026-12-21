/* Fixed operations executed in the paired tab; the server cannot supply JS or URLs.
 * Completely self-contained: leaves zero globals on window, never injects scripts or Trusted Types
 * policies, and matches native Flow Angular URLs, locales, and path prefixes.
 */
async function runFlowOperation(job) {
  try {
    if (location.origin !== 'https://flow.google.com') throw new Error('page_not_ready');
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
    const readInlineWiz = () => {
      let merged = {};
      let blFallback = '';
      const scripts = document.scripts ? Array.from(document.scripts) : [];
      for (const s of scripts) {
        if (s.src) continue;
        const txt = s.textContent || '';
        if (!blFallback) blFallback = txt.match(/boq_labs-ai-sandbox-frontend_[A-Za-z0-9_.-]+/)?.[0] || '';
        if (txt.includes('WIZ_global_data')) {
          const parsed = parseBootstrap(txt);
          if (parsed && typeof parsed === 'object') merged = { ...merged, ...parsed };
        }
      }
      return { wiz: merged, blFallback };
    };

    const liveWiz = window.WIZ_global_data || {};
    const needInline = !liveWiz.oPEP7c || !liveWiz.cfb2h || !liveWiz.FdrFJe || !liveWiz.SNlM0e || !liveWiz.Im6cmf;
    const inline = needInline ? readInlineWiz() : { wiz: {}, blFallback: '' };
    const wiz = { ...inline.wiz, ...liveWiz };
    const email = String(wiz.oPEP7c || '').trim().toLowerCase();
    if (!email) throw new Error('authentication_required');
    if (email !== String(job.email || '').toLowerCase()) throw new Error('account_mismatch');

    if (job.operation === 'captcha') {
      if (!['IMAGE_GENERATION', 'VIDEO_GENERATION', 'UPLOAD_IMAGE'].includes(job.action)) throw new Error('invalid_operation');
      // Use only the CAPTCHA API already loaded by Flow itself. Do not hook
      // global prototypes, capture private functions or inject a CAPTCHA script.
      const api = window.grecaptcha?.enterprise;
      if (typeof api?.execute !== 'function') throw new Error('captcha_library_unavailable');
      if (Function.prototype.toString.call(api.execute).includes('extension_hijack_detected')) throw new Error('captcha_native_reload_required');
      const readyOwner = typeof api.ready === 'function' ? api : window.grecaptcha;
      if (typeof readyOwner?.ready !== 'function') throw new Error('captcha_unavailable');
      const bounded = (operation, timeout) => new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('captcha_timeout')), timeout);
        Promise.resolve().then(operation).then(resolve, reject).finally(() => clearTimeout(timer));
      });
      await bounded(() => new Promise(resolve => readyOwner.ready(resolve)), 10000);
      let token;
      try {
        token = await bounded(() => api.execute((() => {
          const script = Array.from(document.querySelectorAll('script[src]')).find(s => {
            try {
              const u = new URL(s.src, location.href);
              return ['www.google.com', 'www.recaptcha.net'].includes(u.hostname) && u.pathname === '/recaptcha/enterprise.js';
            } catch { return false; }
          });
          const key = script ? new URL(script.src, location.href).searchParams.get('render') : null;
          if (!key || !/^[A-Za-z0-9_-]{20,100}$/.test(key)) throw new Error('captcha_library_unavailable');
          return key;
        })(), { action: job.action }), 30000);
      } catch (error) {
        throw new Error(error.message === 'captcha_timeout' ? 'captcha_timeout' : 'captcha_rejected');
      }
      if (typeof token !== 'string' || !token.trim()) throw new Error('captcha_rejected');
      return { success: true, result: { token, execution_mode: 'public_api' } };
    }

    const allowed = ['jHPbke', 'QI2zvc', 'nzlxg', 'as29s', 'cz8Z4b', 'maseQ', 'ogiZ0b', 'SPrCad', 'jwpduf', 'mrlkwd', 'GN0Bre', 'MZZa6b', 'nprQif', 'eb1hJf', 'fZytfe', 'p0UkFb', 'YhhmEf'];
    if (job.operation !== 'rpc' || !allowed.includes(job.rpc_id) || !Array.isArray(job.argument)) throw new Error('invalid_operation');
    const rawSourcePath = String(job.source_path || '');
    const basePath = /^\/(?:u\/\d+\/)?(?:projects|project\/[a-f0-9-]{36}(?:\/chat)?)$/i.test(rawSourcePath);
    const mediaPath = job.rpc_id === 'as29s' && /^\/(?:u\/\d+\/)?project\/[a-f0-9-]{36}\/edit\/[a-f0-9-]{36}$/i.test(rawSourcePath);
    if (!basePath && !mediaPath) throw new Error('invalid_operation');

    let bl = String(wiz.cfb2h || inline.blFallback || '');
    let sid = String(wiz.FdrFJe || '');
    let xsrf = String(wiz.SNlM0e || '');
    let rawIm = String(wiz.Im6cmf || '');
    if (!bl || !sid || !xsrf) throw new Error('page_not_ready');

    const pageUrl = new URL(location.href);
    const pathPrefix = pageUrl.pathname.match(/^\/u\/(\d+)(?=\/|$)/)?.[0] || '';
    let imBase = /^\/(?:u\/\d+\/)?_\/AiSandboxAngularFrontend$/.test(rawIm)
      ? rawIm
      : `${pathPrefix}/_/AiSandboxAngularFrontend`;

    let resolvedSourcePath = rawSourcePath;
    if (!/^\/u\/\d+\//.test(resolvedSourcePath)) {
      if (resolvedSourcePath === '/projects' && /^\/(?:u\/\d+\/)?project\/[a-f0-9-]{36}$/i.test(pageUrl.pathname)) {
        resolvedSourcePath = pageUrl.pathname;
      } else if (pathPrefix) {
        resolvedSourcePath = `${pathPrefix}${resolvedSourcePath}`;
      }
    }

    const entries = typeof performance !== 'undefined' && performance.getEntriesByType
      ? performance.getEntriesByType('resource')
      : [];
    let nativeHl = '';
    let maxReqId = 0;
    let perfAuthuser = null;
    for (const entry of entries) {
      try {
        const u = new URL(entry.name);
        if (u.origin !== location.origin || !/^\/(?:u\/\d+\/)?_\/AiSandboxAngularFrontend\/data\/batchexecute$/.test(u.pathname)) continue;
        const hlVal = u.searchParams.get('hl');
        if (hlVal && /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(hlVal)) nativeHl = hlVal;
        const reqVal = Number(u.searchParams.get('_reqid'));
        if (Number.isInteger(reqVal) && reqVal > maxReqId) maxReqId = reqVal;
        if (u.searchParams.get('f.sid') === sid) {
          const selector = u.searchParams.get('authuser');
          if (selector !== null && /^\d+$/.test(selector)) perfAuthuser = selector;
        }
      } catch { /* Resource metadata never leaves this page. */ }
    }
    const docLang = String(document.documentElement?.lang || '').trim();
    const hl = nativeHl || (/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(docLang) ? docLang : 'en');
    const initialReqId = maxReqId >= 10000
      ? maxReqId + 100000
      : (Math.floor(Math.random() * 8) + 1) * 100000 + Math.floor(Math.random() * 90000) + 10000;

    const query = new URLSearchParams({
      rpcids: job.rpc_id,
      'source-path': resolvedSourcePath,
      bl,
      'f.sid': sid,
      hl,
      _reqid: String(initialReqId),
      rt: 'c'
    });
    if (!/^\/u\/\d+\//.test(imBase)) {
      const authuser = pageUrl.searchParams.get('authuser') ?? perfAuthuser;
      if (authuser !== undefined && authuser !== null && (/^\d+$/.test(authuser) || authuser.toLowerCase() === email)) {
        query.set('authuser', authuser);
      }
    }

    const refreshBootstrap = async () => {
      try {
        const res = await fetch(pageUrl.href, {
          credentials: 'include',
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.timeout(12000)
        });
        if (!res.ok) return null;
        if (res.url && new URL(res.url).origin !== location.origin) return null;
        const html = await res.text();
        const freshWiz = parseBootstrap(html);
        const freshEmail = String(freshWiz?.oPEP7c || '').trim().toLowerCase();
        const freshBl = String(freshWiz?.cfb2h || html.match(/boq_labs-ai-sandbox-frontend_[A-Za-z0-9_.-]+/)?.[0] || '');
        const freshSid = String(freshWiz?.FdrFJe || '');
        const freshXsrf = String(freshWiz?.SNlM0e || '');
        const freshIm = String(freshWiz?.Im6cmf || '');
        if (!freshEmail || !freshBl || !freshSid || !freshXsrf) return null;
        return { email: freshEmail, bl: freshBl, sid: freshSid, xsrf: freshXsrf, im: freshIm };
      } catch {
        return null;
      }
    };

    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) query.set('_reqid', String(initialReqId + attempt * 100000));
      const url = `${imBase}/data/batchexecute?` + query;
      const body = new URLSearchParams({
        'f.req': JSON.stringify([[[job.rpc_id, JSON.stringify(job.argument), null, 'generic']]]),
        at: xsrf
      });
      let response;
      try {
        response = await fetch(url, {
          method: 'POST',
          credentials: 'include',
          redirect: 'error',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8', 'x-same-domain': '1' },
          body: body.toString(),
          signal: AbortSignal.timeout(Math.max(250, Math.min(110000, (Number(job.timeout_ms) || 120000) - 2000)))
        });
      } catch (error) {
        throw new Error(['AbortError', 'TimeoutError'].includes(error?.name) ? 'request_timeout' : 'network_error');
      }
      if (response.status === 401 || response.status === 403) throw new Error('authentication_required');
      if (response.status === 400 && attempt === 0) {
        const fresh = await refreshBootstrap();
        if (fresh?.email && fresh.email !== email) throw new Error('account_mismatch');
        if (fresh) {
          query.set('bl', fresh.bl);
          query.set('f.sid', fresh.sid);
          xsrf = fresh.xsrf;
          if (/^\/(?:u\/\d+\/)?_\/AiSandboxAngularFrontend$/.test(fresh.im)) imBase = fresh.im;
          continue;
        }
      }
      const text = await response.text();
      if (!response.ok) throw new Error([400, 404, 409, 429, 500, 502, 503].includes(response.status) ? `http_${response.status}` : 'request_failed');
      const replacement = text.match(/\["xsrf"\s*,\s*"((?:\\.|[^"\\])*)"/);
      if (attempt === 0 && replacement) { xsrf = JSON.parse('"' + replacement[1] + '"'); continue; }
      return { success: true, result: { text } };
    }
    throw new Error('authentication_required');
  } catch (error) {
    const allowedErrors = ['authentication_required', 'account_mismatch', 'page_not_ready', 'captcha_native_reload_required', 'captcha_unavailable', 'captcha_script_failed', 'captcha_script_policy', 'captcha_library_unavailable', 'captcha_timeout', 'captcha_rejected', 'invalid_operation', 'request_timeout', 'network_error', 'http_400', 'http_404', 'http_409', 'http_429', 'http_500', 'http_502', 'http_503'];
    return { success: false, error_code: allowedErrors.includes(error.message) ? error.message : 'request_failed' };
  }
}
