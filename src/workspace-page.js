import { shareHead } from './workspace-assets.js';
import { canonical } from './public-discovery.js';
import { faqLink, siteBrand, siteFooter, siteIcons } from './site-frame.js';
import { escapeHtml } from './film-embed.js';
import { hidden } from './offer-fields.js';

const publicDescriptions = new Map([
  ['Rent and sell independent films on your own site', 'Rent and sell your film on your own site. Stream takes 0% of your sales. We only get paid when a viewer leaves an optional platform tip.'],
  ['Sign up', 'Share a cut privately or rent and sell your film on your own site. You set the price and keep the rights.'],
  ['Sign in', 'Sign in to Stream with a private email link.'],
  ['Screening room', 'Find public films and programs on Stream. For a private screening, use the link the filmmaker sent you.'],
  ['Coming Soon', 'See what’s coming to Stream. Try the new player sizes and see how private notes, viewing reports and downloads could work on a screening link.'],
  ['FAQ', 'How do I put a film on my site? What does it cost? How do I get paid? Find answers about screenings, programs, storage and sales.'],
  ['Privacy policy', 'How Stream uses information when you watch, rent, buy or release a film, and how to reach us about your data.'],
  ['Filmmaker agreement', 'The terms for sharing and selling your films on Stream, including rights, storage, payments and viewer privacy.'],
  ['Subprocessors', 'Which services help Dust Wave run Stream, what information they receive and why.']
]);

export const signInPath = '/admin/sign-in';

// Both existing session cookies reach this path, including on visits from public pages.
export const headerSessionPath = '/setup/admin/header-session';
export const dashboardPath = admin => admin ? '/setup/admin' : '/setup/dashboard';
export const signOutPath = admin => admin ? '/setup/admin/sign-out' : '/setup/sign-out';

function accountActions(csrf, admin) {
  return `<form class="account-actions" method="post" action="${signOutPath(admin)}">
    <a href="${dashboardPath(admin)}" data-dashboard>Dashboard</a>${hidden('csrf', csrf)}
    <button class="sign-out" type="submit">Sign out</button></form>`;
}

export function workspacePage(title, csrf, content, { dashboard = false, builder = false, filmUpload = false, vimeo = false, programEditor = false, programPreview = false, admin = false, faq = false, reference = false, signIn = false, guestSignIn = true, landing = false, publicPath = landing ? '/' : '', viewer = false, screening = false, home = admin ? '/setup/admin' : '/', turnstile = false } = {}) {
  const current = ' aria-current="page"';
  const comingSoon = publicPath === '/coming-soon';
  const url = !viewer && !csrf && canonical(publicPath);
  const pageTitle = escapeHtml(title) + ' · Stream';
  const description = escapeHtml(publicDescriptions.get(title) || '');
  const image = canonical('/') + 'stream-social.png';
  const imageAlt = 'Stream. Rent your film. We take 0%.';
  const checkSession = !csrf && !viewer;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="referrer" content="strict-origin">
    ${siteIcons}
    ${description ? `<meta name="description" content="${description}">` : ''}
    ${url ? `<link rel="canonical" href="${url}">
    <meta property="og:type" content="website"><meta property="og:site_name" content="Stream">
    <meta property="og:url" content="${url}"><meta property="og:title" content="${pageTitle}">
    <meta property="og:description" content="${description}">
    <meta property="og:image" content="${image}"><meta property="og:image:secure_url" content="${image}">
    <meta property="og:image:type" content="image/png"><meta property="og:image:alt" content="${imageAlt}">
    <meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
    <meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${pageTitle}">
    <meta name="twitter:description" content="${description}">
    <meta name="twitter:image" content="${image}"><meta name="twitter:image:alt" content="${imageAlt}">` : '<meta name="robots" content="noindex">'}
    <title>${pageTitle}</title><link rel="stylesheet" href="/site-frame.css"><link rel="stylesheet" href="/filmmaker.css">
    <link rel="stylesheet" href="/appearance.css">
    <link rel="stylesheet" href="/filmmaker-dark.css" media="(prefers-color-scheme: dark)" data-appearance-dark>
    ${(builder || programEditor || filmUpload) ? '<script type="module" src="/setup/poster-preview.js"></script>' : ''}
    ${landing ? '<link rel="stylesheet" href="/filmmaker-home.css"><script type="module" src="/setup/filmmaker-home.js"></script>' : ''}
    ${faq || comingSoon ? '<link rel="stylesheet" href="/faq.css">' : ''}
    ${faq ? '<script type="module" src="/setup/chart.js"></script>' : ''}
    ${comingSoon ? '<link rel="stylesheet" href="/coming-soon.css">' : ''}
    ${screening ? '<link rel="stylesheet" href="/screening.css">' : ''}
    ${checkSession ? '<script type="module" src="/setup/header-session.js"></script>' : ''}
    ${programPreview ? '<link rel="stylesheet" href="/program-lineup.css">' : ''}
    <script src="/appearance.js" data-appearance-key="stream.filmmaker.appearance"></script>
    <script type="module" src="/select-focus.js"></script>
    ${csrf ? '<script type="module" src="/setup/field-help.js"></script>' : ''}
    ${turnstile ? '<script src="/setup/turnstile-size.js" defer></script>' : ''}
    ${signIn ? '<script src="/setup/sign-in.js" defer></script>' : csrf && !admin ? `<script type="module" src="/setup/navigation.js"${builder ? ' blocking="render"' : ''}></script>` : ''}
    ${(builder || admin) && csrf ? '<script type="module" src="/setup/analytics-refresh.js"></script>' : ''}
    ${builder ? shareHead : ''}
    ${builder ? '<script type="module" src="/setup/dashboard.js"></script>' : ''}
    ${programEditor ? '<script type="module" src="/setup/program-editor.js"></script>' : ''}
    ${builder || programEditor ? '<script type="module" src="/setup/thumbnail.js"></script>' : ''}
    ${vimeo ? '<script type="module" src="/setup/vimeo-selection.js"></script>' : ''}
    ${filmUpload ? '<script type="module" src="/setup/video-upload.js"></script>' : ''}</head>
    <body${csrf || admin ? ' class="admin-workspace"' : ''}><a class="skip" href="#main">Skip to content</a>
    <header class="masthead"><div class="bar">${siteBrand(home)}
      ${faqLink(faq, admin ? '/setup/admin/faq' : csrf ? '/setup/faq' : '/faq')}
      ${guestSignIn && checkSession ? `<a href="${signInPath}" data-guest-sign-in>Sign in</a>` : ''}
      ${csrf ? accountActions(csrf, admin) : checkSession ? `<template data-header-session="${headerSessionPath}">${accountActions('', false)}</template>` : ''}</div></header>
      ${csrf && !admin ? `<nav class="workspace-nav" aria-label="Workspace navigation"><div class="tab-bar">
        <a href="/setup/dashboard"${dashboard && !faq ? current : ''}>Dashboard</a>
        <a href="/setup/settings"${dashboard || faq || reference ? '' : current}>Settings</a>
      </div></nav>` : ''}
    <main class="setup-shell${landing ? ' filmmaker-home' : faq || comingSoon ? ' reference-content' : screening ? ' screening-room' : ''}" id="main" tabindex="-1">${content}</main>
    ${siteFooter(home, publicPath)}</body></html>`;
}
