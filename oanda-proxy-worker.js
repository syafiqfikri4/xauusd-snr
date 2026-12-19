// Optional Cloudflare Worker proxy, only needed if Safari blocks direct calls to OANDA.
// Deploy free at workers.cloudflare.com, then paste the worker URL into Tetapan > Proxy.
// It forwards /v3/... requests to OANDA with the token the app sends. It stores nothing.
export default {
  async fetch(req) {
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Accept-Datetime-Format, X-Oanda-Env', 'Access-Control-Allow-Methods': 'GET, OPTIONS' };
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    const u = new URL(req.url);
    if (!u.pathname.startsWith('/v3/instruments/')) return new Response('Not allowed', { status: 403, headers: cors });
    const host = req.headers.get('X-Oanda-Env') === 'live' ? 'https://api-fxtrade.oanda.com' : 'https://api-fxpractice.oanda.com';
    const r = await fetch(host + u.pathname + u.search, { headers: { Authorization: req.headers.get('Authorization') || '', 'Accept-Datetime-Format': 'UNIX' } });
    const h = new Headers(r.headers); for (const [k, v] of Object.entries(cors)) h.set(k, v);
    return new Response(r.body, { status: r.status, headers: h });
  },
};
