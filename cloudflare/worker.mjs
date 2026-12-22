const FORWARDED_REQUEST_HEADERS = [
  'authorization',
  'cookie',
  'content-type',
  'content-range',
  'content-length',
  'origin',
  'x-nexus-role',
  'x-requested-with',
  'accept',
  'accept-encoding',
  'range',
  'if-range',
  'if-none-match',
  'if-modified-since',
  'user-agent',
  'access-control-request-method',
  'access-control-request-headers'
];

const FORWARDED_RESPONSE_HEADERS = [
  'content-type',
  'content-disposition',
  'content-range',
  'accept-ranges',
  'content-length',
  'content-encoding',
  'cache-control',
  'etag',
  'last-modified',
  'vary',
  'location',
  'retry-after',
  'x-content-type-options',
  'access-control-allow-origin',
  'access-control-allow-credentials',
  'access-control-allow-methods',
  'access-control-allow-headers',
  'access-control-expose-headers',
  'access-control-max-age'
];

function isApiPath(pathname) {
  return pathname === '/api' || pathname.startsWith('/api/') || pathname === '/auth/callback';
}

function jsonError(status, message) {
  return new Response(JSON.stringify({ statusCode: status, message }), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff'
    }
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (isApiPath(url.pathname)) {
      const upstream = env.NEXUS_API_ORIGIN?.trim();
      if (!upstream) {
        return jsonError(
          503,
          'NEXUS_API_ORIGIN is not configured on the Cloudflare Worker.'
        );
      }

      try {
        const origin = new URL(upstream);
        if (origin.protocol !== 'https:') {
          return jsonError(502, 'Invalid upstream API protocol. HTTPS is required.');
        }

        const target = new URL(url.pathname + url.search, origin);
        const headers = new Headers();
        for (const name of FORWARDED_REQUEST_HEADERS) {
          const value = request.headers.get(name);
          if (value) headers.set(name, value);
        }
        headers.set('x-forwarded-host', url.host);
        headers.set('x-forwarded-proto', url.protocol.replace(':', ''));

        const method = request.method.toUpperCase();
        const hasBody = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';

        const upstreamRes = await fetch(target.toString(), {
          method,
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

        // Never cache authenticated or dynamic API responses at the edge/browser.
        if (!responseHeaders.has('cache-control')) {
          responseHeaders.set('cache-control', 'no-store');
        }
        responseHeaders.set('x-content-type-options', 'nosniff');

        return new Response(method === 'HEAD' ? null : upstreamRes.body, {
          status: upstreamRes.status,
          statusText: upstreamRes.statusText,
          headers: responseHeaders
        });
      } catch (err) {
        if (err && typeof err === 'object' && err.name === 'AbortError') {
          return jsonError(504, 'The NEXUS API upstream timed out.');
        }
        return jsonError(502, 'The NEXUS API upstream is temporarily unreachable.');
      }
    }

    return env.ASSETS.fetch(request);
  }
};
