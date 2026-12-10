import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export const config = {
  api: {
    bodyParser: false
  }
};

function normalizeIncomingUrl(request) {
  const incoming = new URL(request.url || '/', 'https://nexus.invalid');
  const route = request.query?.nexusPath;
  if (typeof route === 'string') {
    if (route !== '__auth_callback' && (!/^[a-zA-Z0-9_./-]+$/.test(route) || route.includes('..') || route.split('/').some(s => !s))) {
      return null;
    }
    incoming.searchParams.delete('nexusPath');
    const query = incoming.searchParams.toString();
    const pathname = route === '__auth_callback' ? '/auth/callback' : '/api/' + route;
    request.url = pathname + (query ? '?' + query : '');
  }
  return request.url;
}

export default async function handler(request, response) {
  const upstream = process.env.NEXUS_API_ORIGIN?.trim();
  const normalizedUrl = normalizeIncomingUrl(request);
  if (normalizedUrl === null) {
    return response.status(400).json({ message: 'Invalid API path' });
  }

  if (upstream) {
    try {
      const origin = new URL(upstream);
      if (origin.protocol !== 'https:') throw new Error('HTTPS upstream required');
      const target = new URL(normalizedUrl, origin);
      const headers = new Headers();
      for (const name of ['authorization', 'cookie', 'content-type', 'origin', 'x-nexus-role', 'accept', 'range']) {
        const value = request.headers[name];
        if (typeof value === 'string') headers.set(name, value);
      }
      const chunks = [];
      if (!['GET', 'HEAD'].includes(request.method || 'GET')) {
        for await (const chunk of request) chunks.push(chunk);
      }
      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      const result = await fetch(target, { method: request.method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(25000) });
      for (const name of ['content-type', 'content-disposition', 'content-range', 'accept-ranges', 'content-length']) {
        const value = result.headers.get(name);
        if (value) response.setHeader(name, value);
      }
      const cookies = result.headers.getSetCookie();
      if (cookies.length) response.setHeader('Set-Cookie', cookies);
      response.setHeader('Cache-Control', 'no-store');
      return response.status(result.status).send(Buffer.from(await result.arrayBuffer()));
    } catch {
      return response.status(502).json({ message: 'The NEXUS API is temporarily unreachable.' });
    }
  }

  try {
    const { getVercelHandler } = require('../dist-server/src/server/main.js');
    const expressApp = await getVercelHandler();
    return expressApp(request, response);
  } catch (error) {
    console.error('Vercel handler initialization failed:', error);
    return response.status(500).json({ message: 'NEXUS API failed to initialize' });
  }
}
