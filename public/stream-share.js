// A missing social asset must never interrupt playback, checkout or the editor.
import './share-links-browser.js';
import './share-bar-browser.js';

for (const host of document.querySelectorAll('.stream-share')) {
  const builder = host.closest('.film-sharing');
  const link = builder?.querySelector('.player-link');
  const title = builder?.querySelector('iframe').title || document.querySelector('meta[property="og:title"]')?.content;
  function update() {
    // Share the public player, never the editor preview or current address.
    const url = link?.value || document.querySelector('meta[property="og:url"]')?.content;
    if (!title || !url) return;
    const player = new URL(url);
    const broadside = player.searchParams.get('poster') === 'broadside';
    host.classList.toggle('share-broadside', broadside);
    globalThis.DustWaveShareBar.mount(host, { title, url }, {
      image: {
        brand: 'Stream', layout: broadside ? 'frame' : 'center',
        background: broadside ? '#faf9f4' : '#151513', ink: broadside ? '#171713' : '#f6f2e8',
        // Without a poster /card.jpg is already a title card. Draw the title once.
        src: host.hasAttribute('data-poster-image') ? player.pathname.replace(/\/$/, '') + '/card.jpg' : ''
      },
      compact: true, icons: '/share-icons.svg'
    });
    // Keep field help inside the modal so it's available to keyboard and touch users.
    if (!builder) return;
    for (const input of host.querySelectorAll('input')) {
      const tip = document.createElement('small');
      tip.id = builder.id + (input.readOnly ? '-copy' : '-server');
      tip.setAttribute('role', 'tooltip');
      tip.textContent = input.readOnly
        ? 'Copy this public link with your selected poster and details.'
        : 'Enter your server name, such as mastodon.social, without your username.';
      input.setAttribute('aria-describedby', tip.id);
      input.after(tip);
    }
  }
  link?.addEventListener('change', update);
  update();
}
