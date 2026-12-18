import { canonical } from '../src/public-discovery.js';

export function publicViewerBasics(request,env) {
  if (!['GET','HEAD'].includes(request.method)) return;
  const path = new URL(request.url).pathname;
  const destination = canonical(path);
  if (destination) return Response.redirect(destination,303);
  if (['/favicon.svg','/favicon.ico','/apple-touch-icon.png'].includes(path)) return env.ASSETS.fetch(request);
  if (path === '/robots.txt') return new Response(request.method === 'HEAD' ? null : 'User-agent: *\nAllow: /embed/\nAllow: /oembed?\nDisallow: /\n',{
    headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'public, max-age=3600'}
  });
}
