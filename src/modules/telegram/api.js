// Telegram Bot API klienti (tashqi kutubxonasiz, Node 22 fetch). Token xato matnlariga tushmaydi.
class TgError extends Error {
  constructor(method, body, status) {
    super(`${method}: ${body?.description || `HTTP ${status}`}`);
    this.code = body?.error_code ?? status;
    this.retryAfter = body?.parameters?.retry_after ?? null;
  }
}

function createApi({ token, baseUrl = 'https://api.telegram.org', fetchImpl = fetch }) {
  async function call(method, params = {}, { timeoutMs = 20_000 } = {}) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    let res;
    try {
      res = await fetchImpl(`${baseUrl}/bot${token}/${method}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params), signal: ctl.signal,
      });
    } catch (e) {
      throw new TgError(method, { description: e.name === 'AbortError' ? 'timeout' : 'tarmoq xatosi' }, 0);
    } finally {
      clearTimeout(timer);
    }
    let body = null;
    try { body = await res.json(); } catch { /* JSON emas */ }
    if (!res.ok || !body?.ok) throw new TgError(method, body, res.status);
    return body.result;
  }
  return { call };
}

module.exports = { createApi, TgError };
