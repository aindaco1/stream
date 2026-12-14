const mark = '/favicon.svg?v=2';
export const siteIcons = `<link rel="icon" href="/favicon.ico?v=2" sizes="16x16 32x32 48x48">
    <link rel="icon" href="${mark}" media="(prefers-reduced-motion: no-preference)" type="image/svg+xml" sizes="any">
    <link rel="apple-touch-icon" href="/apple-touch-icon.png?v=2" sizes="180x180">`;

export function siteBrand(home) {
  const layers = ['mark', 'trail1', 'trail2', 'trail3', 'trail4'].map(id => `<use href="${mark}#${id}"/>`).join('');
  return `<a class="brand" href="${home}" aria-label="Stream home"><svg viewBox="0 0 64 64" width="40" height="40" aria-hidden="true">${layers}</svg>Stream</a>`;
}

export function faqLink(current = false, href = '/faq') {
  return `<a href="${href}"${current ? ' aria-current="page"' : ''}>FAQ</a>`;
}

export function siteFooter(home, publicPath) {
  return `<footer class="site-footer"><div class="site-footer-inner">
    <a href="${home}" aria-label="Stream home"><img src="/dust-wave-square.webp" alt="" width="32" height="32"></a>
    <span>(ɔ) ${new Date().getUTCFullYear()} DUST WAVE</span>
    <nav class="footer-links" aria-label="Footer">
      <a href="/coming-soon"${publicPath === '/coming-soon' ? ' aria-current="page"' : ''}>Coming Soon</a>
      <a href="/terms">Filmmaker agreement</a>
      <a href="/privacy" aria-label="Privacy policy">Privacy<span> policy</span></a>
      <a href="/subprocessors">Subprocessors</a>
    </nav>
    <label class="appearance" title="Appearance"><select aria-label="Appearance" data-appearance-select>
      <option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option>
    </select></label>
  </div></footer>`;
}
