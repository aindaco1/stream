// Never derive canonical URLs from the request Host, query string or a title in the catalog.
const site = 'https://streamyourfilm.com';
export const footerPaths = ['/coming-soon', '/terms', '/privacy', '/subprocessors'];
const pages = ['/', '/faq', ...footerPaths];

export function canonical(path) {
  return pages.includes(path) ? site + path : '';
}

export function discoveryFile(path) {
  if (path === '/robots.txt') return {
    type: 'text/plain; charset=utf-8',
    body: 'User-agent: *\nAllow: /\nSitemap: ' + site + '/sitemap.xml\n'
  };
  if (path === '/sitemap.xml') return {
    type: 'application/xml; charset=utf-8',
    body: '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
      pages.map(page => '  <url><loc>' + canonical(page) + '</loc></url>').join('\n') + '\n</urlset>\n'
  };
}
