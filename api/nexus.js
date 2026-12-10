export default async function proxy(request, response) {
  const upstream = process.env.NEXUS_API_ORIGIN;
  if (!upstream) return response.status(503).json({ message: 'The NEXUS API has not been configured for this deployment.' });
  const incoming = new URL(request.url, 'https://nexus.invalid');
  const route = request.query.nexusPath;
  if (typeof route !== 'string' || !/^[a-zA-Z0-9_/-]+$/.test(route) || route.split('/').some(segment => !segment)) {
    return response.status(400).json({ message: 'Invalid API path' });
  }
  try {
    const origin = new URL(upstream);
    if (origin.protocol !== 'https:') throw new Error('HTTPS upstream required');
    const target = new URL('/api/' + route, origin);
    incoming.searchParams.delete('nexusPath');
    target.search = incoming.searchParams.toString();
    const headers = new Headers();
    for (const name of ['authorization', 'cookie', 'content-type', 'origin', 'x-nexus-role', 'accept']) {
      const value = request.headers[name];
      if (typeof value === 'string') headers.set(name, value);
    }
    const body = ['GET', 'HEAD'].includes(request.method) || request.body == null ? undefined :
      typeof request.body === 'string' || Buffer.isBuffer(request.body) ? request.body : JSON.stringify(request.body);
    const result = await fetch(target, { method: request.method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(20000) });
    for (const name of ['content-type', 'content-disposition']) {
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
