// Paths are relative to src for both the local server and the Worker asset build.
export const workspaceScripts = {
  '/setup/filmmaker-home.js': '../public/filmmaker-home.js',
  '/setup/chart.js': '../public/chart.js',
  '/setup/turnstile-size.js': '@dustwave/admin-shell/turnstile-browser',
  '/setup/header-session.js': '../public/header-session.js',
  '/setup/sign-in.js': '../public/sign-in.js',
  '/setup/appearance.js': '@dustwave/admin-shell/appearance-browser',
  '/setup/film-embed.js': './film-embed.js',
  '/setup/poster-display.js': '../public/poster-display.js',
  '/setup/program-player.js': '../public/program-player.js',
  '/setup/poster-preview.js': '../public/poster-preview.js',
  '/setup/program-editor.js': '../public/program-editor.js',
  '/setup/field-help-browser.js': '@dustwave/admin-shell/field-help-browser',
  '/setup/field-help.js': '../public/field-help.js',
  '/setup/analytics-refresh.js': '../public/analytics-refresh.js',
  '/setup/multi-item.js': '@dustwave/admin-shell/multi-item-input-browser',
  '/setup/table-rows.js': '@dustwave/admin-shell/table-rows-browser',
  '/setup/mailbox.js': './mailbox.js',
  '/setup/dashboard.js': '../public/setup-dashboard.js',
  '/setup/save-state.js': '../public/save-state.js',
  '/setup/thumbnail.js': '../public/thumbnail.js',
  '/setup/thumbnail-frame.js': './thumbnail-frame.js',
  '/setup/vimeo-selection.js': '../public/vimeo-selection.js',
  '/setup/video-upload.js': '../public/video-upload.js',
  '/setup/navigation.js': '../public/setup-navigation.js',
  '/setup/tabs.js': '@dustwave/admin-shell/tabs',
  '/setup/tabs-browser.js': '@dustwave/admin-shell/tabs-browser'
};

export const exampleMedia = {
  '/market-street-excerpt.mp4': '../public/market-street-excerpt.mp4',
  '/example/market-street/film.mp4': '../public/market-street.mp4'
};

// Shared by the local viewer, hosted player and filmmaker workspace.
export const shareAssets = {
  '/share-links-browser.js': '@dustwave/site-shell/share-links-browser',
  '/share-bar-browser.js': '@dustwave/site-shell/share-bar-browser',
  '/share-bar.css': '@dustwave/site-shell/share-bar.css',
  '/share-icons.svg': '@dustwave/site-shell/share-icons.svg',
  '/stream-share.js': '../public/stream-share.js',
  '/stream-share.css': '../public/stream-share.css'
};

export const shareHead = '<link rel="stylesheet" href="/share-bar.css"><link rel="stylesheet" href="/stream-share.css"><script type="module" src="/stream-share.js"></script>';

export const workspaceAssets = {
  ...shareAssets,
  ...exampleMedia,
  ...workspaceScripts,
  '/favicon.svg': '../public/favicon.svg',
  '/favicon.ico': '../public/favicon.ico',
  '/apple-touch-icon.png': '../public/apple-touch-icon.png',
  '/dust-wave-square.webp': '../public/dust-wave-square.webp',
  '/program-lineup.css': '../public/program-lineup.css',
  '/poster.css': '../public/poster.css',
  '/style.css': '../public/style.css',
  '/offer-display.js': '../public/offer-display.js',
  '/platform-tip.js': '@dustwave/worker-core/platform-tip',
  '/stripe-script.js': '../public/stripe-script.js',
  '/payment.js': '../public/payment.js',
  '/play-excerpt.js': '../public/play-excerpt.js',
  '/faq-player.png': '../public/faq-player.png',
  '/stream-social.png': '../public/stream-social.png',
  '/coming-soon.css': '../public/coming-soon.css',
  '/faq.css': '../public/faq.css',
  '/filmmaker-home.css': '../public/filmmaker-home.css',
  '/program.svg': '../public/program.svg',
  '/market-street-still.webp': '../public/market-street-still.webp',
  '/site-frame.css': '../public/site-frame.css',
  '/filmmaker.css': '../public/setup.css',
  '/filmmaker-dark.css': '../public/setup-dark.css',
  '/select-focus.js': '../public/select-focus.js',
  '/appearance.css': '@dustwave/admin-shell/appearance.css',
  '/appearance.js': '@dustwave/admin-shell/appearance-browser'
};
