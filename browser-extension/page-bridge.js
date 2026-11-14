/* Fixed operations executed in the paired tab; the server cannot supply JS or URLs. */
async function runFlowOperation(job) {
  try {
    const wiz = window.WIZ_global_data || {};
    if (location.origin !== 'https://flow.google.com') throw new Error('page_not_ready');
    const session = window.__flowConnectorPageSession;
    const pageContext = session ? await session.read(true) : null;
    const email = pageContext?.email || String(wiz.oPEP7c || '').trim().toLowerCase();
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
      try { token = await bounded(() => api.execute((() => {
        const script = Array.from(document.querySelectorAll('script[src]')).find(s => {
          try { const u = new URL(s.src, location.href); return ['www.google.com', 'www.recaptcha.net'].includes(u.hostname) && u.pathname === '/recaptcha/enterprise.js'; } catch { return false; }
        });
        const key = script ? new URL(script.src, location.href).searchParams.get('render') : null;
        if (!key || !/^[A-Za-z0-9_-]{20,100}$/.test(key)) throw new Error('captcha_library_unavailable');
        return key;
      })(), {action: job.action}), 30000); }
      catch (error) { throw new Error(error.message === 'captcha_timeout' ? 'captcha_timeout' : 'captcha_rejected'); }
      if (typeof token !== 'string' || !token.trim()) throw new Error('captcha_rejected');
      return {success: true, result: {token, execution_mode: 'public_api'}};
    }
    const allowed = ['jHPbke', 'QI2zvc', 'nzlxg', 'as29s', 'cz8Z4b', 'maseQ', 'ogiZ0b', 'SPrCad', 'jwpduf', 'mrlkwd', 'GN0Bre', 'MZZa6b', 'nprQif', 'eb1hJf', 'fZytfe', 'p0UkFb', 'YhhmEf'];
    if (job.operation !== 'rpc' || !allowed.includes(job.rpc_id) || !Array.isArray(job.argument)) throw new Error('invalid_operation');
    const basePath = /^\/(projects|project\/[a-f0-9-]{36})$/i.test(job.source_path);
    const mediaPath = job.rpc_id === 'as29s' && /^\/project\/[a-f0-9-]{36}\/edit\/[a-f0-9-]{36}$/i.test(job.source_path);
    if (!basePath && !mediaPath) throw new Error('invalid_operation');
    const html = document.documentElement.innerHTML;
    const bl = pageContext?.bl || String(wiz.cfb2h || html.match(/boq_labs-ai-sandbox-frontend_[A-Za-z0-9_.-]+/)?.[0] || '');
    const sid = pageContext?.sid || String(wiz.FdrFJe || '');
    let xsrf = pageContext?.xsrf || String(wiz.SNlM0e || '');
    if (!bl || !sid || !xsrf) throw new Error('page_not_ready');
    const query = new URLSearchParams({rpcids: job.rpc_id, 'source-path': job.source_path, bl, 'f.sid': sid, hl: 'en', _reqid: String(Math.floor(Math.random() * 80000) + 10000), rt: 'c'});
    // Preserve the account selector actually used by this page. Account switching
    // can remove it from the address bar while native RPCs still carry it.
    const pageUrl = new URL(location.href);
    let authuser = pageUrl.searchParams.get('authuser') ?? pageUrl.pathname.match(/^\/u\/(\d+)(?:\/|$)/)?.[1];
    if (authuser == null && typeof performance !== 'undefined' && performance.getEntriesByType) {
      for (const entry of performance.getEntriesByType('resource').slice().reverse()) {
        try {
          const native = new URL(entry.name);
          if (native.origin !== location.origin || native.pathname !== '/_/AiSandboxAngularFrontend/data/batchexecute') continue;
          if (native.searchParams.get('f.sid') !== sid) continue;
          const selector = native.searchParams.get('authuser');
          if (selector !== null && /^\d+$/.test(selector)) { authuser = selector; break; }
        } catch { /* Resource metadata never leaves this page. */ }
      }
    }
    if (authuser !== undefined && authuser !== null && (/^\d+$/.test(authuser) || authuser.toLowerCase() === email)) query.set('authuser', authuser);
    for (let attempt = 0; attempt < 2; attempt++) {
      const url = '/_/AiSandboxAngularFrontend/data/batchexecute?' + query;
      const body = new URLSearchParams({'f.req': JSON.stringify([[[job.rpc_id, JSON.stringify(job.argument), null, 'generic']]]), at: xsrf});
      let response;
      try { response = await fetch(url, {method: 'POST', credentials: 'include', redirect: 'error', headers: {'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8', 'x-same-domain': '1'}, body: body.toString(), signal: AbortSignal.timeout(Math.max(250, Math.min(110000, (Number(job.timeout_ms) || 120000) - 2000)))}); }
      catch (error) { throw new Error(['AbortError', 'TimeoutError'].includes(error?.name) ? 'request_timeout' : 'network_error'); }
      if (response.status === 401 || response.status === 403) { session?.clear(); throw new Error('authentication_required'); }
      if (response.status === 400 && attempt === 0 && session) {
        const fresh = await session.read(true, true);
        if (fresh?.email && fresh.email !== email) throw new Error('account_mismatch');
        if (fresh) { query.set('bl', fresh.bl); query.set('f.sid', fresh.sid); xsrf = fresh.xsrf; continue; }
      }
      const text = await response.text();
      if (!response.ok) throw new Error([400, 404, 409, 429, 500, 502, 503].includes(response.status) ? `http_${response.status}` : 'request_failed');
      const replacement = text.match(/\["xsrf"\s*,\s*"((?:\\.|[^"\\])*)"/);
      if (attempt === 0 && replacement) { xsrf = JSON.parse('"' + replacement[1] + '"'); continue; }
      return {success: true, result: {text}};
    }
    throw new Error('authentication_required');
  } catch (error) {
    const allowedErrors = ['authentication_required', 'account_mismatch', 'page_not_ready', 'captcha_native_reload_required', 'captcha_unavailable', 'captcha_script_failed', 'captcha_script_policy', 'captcha_library_unavailable', 'captcha_timeout', 'captcha_rejected', 'invalid_operation', 'request_timeout', 'network_error', 'http_400', 'http_404', 'http_409', 'http_429', 'http_500', 'http_502', 'http_503'];
    return {success: false, error_code: allowedErrors.includes(error.message) ? error.message : 'request_failed'};
  }
}
