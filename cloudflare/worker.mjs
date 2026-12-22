const FORWARDED_REQUEST_HEADERS = [
  'authorization',
  'cookie',
  'content-type',
  'origin',
  'x-nexus-role',
  'accept',
  'range',
  'if-range'
];

const FORWARDED_RESPONSE_HEADERS = [
  'content-type',
  'content-disposition',
  'content-range',
  'accept-ranges',
  'content-length',
  'cache-control'
];

function isApiPath(pathname) {
  return pathname === '/api' || pathname.startsWith('/api/') || pathname === '/auth/callback';
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (isApiPath(url.pathname)) {
      const upstream = env.NEXUS_API_ORIGIN?.trim();
      if (!upstream) {
        return new Response(
          JSON.stringify({
            message: 'NEXUS_API_ORIGIN is not configured on Cloudflare Worker. Point it to your Node.js API origin (e.g. Render, Railway, or Cloudflare Tunnel).'
          }),
          {
            status: 503,
            headers: {
              'content-type': 'application/json; charset=utf-8',
              'cache-control': 'no-store'
            }
          }
        );
      }

      try {
        const origin = new URL(upstream);
        if (origin.protocol !== 'https:') {
          throw new Error('NEXUS_API_ORIGIN must use HTTPS');
        }
        const target = new URL(url.pathname + url.search, origin);
        const headers = new Headers();
        for (const name of FORWARDED_REQUEST_HEADERS) {
          const value = request.headers.get(name);
          if (value) headers.set(name, value);
        }
        headers.set('x-forwarded-host', url.host);
        headers.set('x-forwarded-proto', url.protocol.replace(':', ''));

        const hasBody = !['GET', 'HEAD'].includes(request.method.toUpperCase());
        const upstreamRes = await fetch(target.toString(), {
          method: request.method,
          headers,
          body: hasBody ? request.body : undefined,
          redirect: 'manual'
        });

        const responseHeaders = new Headers();
        for (const name of FORWARDED_RESPONSE_HEADERS) {
          const value = upstreamRes.headers.get(name);
          if (value) responseHeaders.set(name, value);
        }
        if (typeof upstreamRes.headers.getSetCookie === 'function') {
          for (const cookie of upstreamRes.headers.getSetCookie()) {
            responseHeaders.append('set-cookie', cookie);
          }
        } else {
          const setCookie = upstreamRes.headers.get('set-cookie');
          if (setCookie) responseHeaders.set('set-cookie', setCookie);
        }
        if (!responseHeaders.has('cache-control')) {
          responseHeaders.set('cache-control', 'no-store');
        }

        return new Response(upstreamRes.body, {
          status: upstreamRes.status,
          statusText: upstreamRes.statusText,
          headers: responseHeaders
        });
      } catch {
        return new Response(
          JSON.stringify({ message: 'The NEXUS API upstream is temporarily unreachable.' }),
          {
            status: 502,
            headers: {
              'content-type': 'application/json; charset=utf-8',
              'cache-control': 'no-store'
            }
          }
        );
      }
    }

    return env.ASSETS.fetch(request);
  }
};
