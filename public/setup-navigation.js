import { mountAccessibleTabs, mountResponsiveTabSelect } from './tabs.js';
import { watchSave } from './save-state.js';

for (const button of document.querySelectorAll('.coupon-editor button[value=save]')) watchSave(button);
for (const field of document.querySelectorAll('input[name=tokenValue], input[name=secretAccessKey], input[name=token]')) {
  const button = field.form?.querySelector('button:not([type=button])');
  if (button) watchSave(button);
}

const workspace = document.querySelector('.workspace-nav');
const links = workspace.querySelectorAll('a[href]');
const currentPage = workspace.querySelector('[aria-current="page"]')?.getAttribute('href') || '';
const pages = mountResponsiveTabSelect(workspace, {
  tabList: workspace.querySelector('.tab-bar'),
  tabs: links,
  label: workspace.getAttribute('aria-label'),
  value: link => link.getAttribute('href'),
  activeValue: currentPage,
  activate: path => location.assign(path)
});
if (!currentPage) {
  const here = new Option(document.querySelector('main h1').textContent, '', true, true);
  here.disabled = true;
  pages.select.prepend(here);
}
// A history traversal can restore a select's old form value from the page cache.
window.addEventListener('pageshow', () => { pages.select.value = currentPage; });

// Older setup links pointed to a film tab. Its contents now live on Dashboard.
if (location.pathname === '/setup/settings' && location.hash === '#film') location.replace('/setup/dashboard#films');
const sections = document.querySelector('.workspace-sections');
if (sections) {
  const list = sections.querySelector('.subtabs');
  list.setAttribute('role', 'tablist');
  for (const link of list.querySelectorAll('[data-tab]')) {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.id = link.id;
    tab.dataset.tab = link.dataset.tab;
    tab.textContent = link.textContent;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', tab.dataset.tab);
    link.replaceWith(tab);
    // Each panel has controls. A tabindex here would focus the whole panel
    // when the browser follows its fragment on a fresh page.
    const panel = document.getElementById(tab.dataset.tab);
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', tab.id);
  }

  let activeSection;
  let restoring = true;
  const tabs = mountAccessibleTabs(sections, {
    initialTab: sections.dataset.initial,
    responsiveSelect: { tabList: list, label: list.getAttribute('aria-label') },
    storage: null,
    onSelect(name, tab) {
      const pageLink = document.getElementById(name)?.querySelector('[data-load-section]');
      if (pageLink) {
        if (restoring) location.replace(pageLink.href);
        else {
          // Keep arrow-key navigation on the tab across a lazy page load.
          const url = new URL(pageLink.href);
          if (tab.matches(':focus-visible')) url.hash = tab.id;
          location.assign(url.href);
        }
        return;
      }
      if (!restoring && activeSection !== name) history.pushState(null, '', currentPage + '#' + name);
      activeSection = name;
    }
  });
  // Give form responses a reloadable URL for the section containing their feedback.
  if (location.pathname !== currentPage) history.replaceState(null, '', currentPage + '#' + sections.dataset.initial);
  function restore() {
    const target = document.getElementById(location.hash.slice(1));
    const panel = target?.closest('.workspace-panel');
    const section = panel?.id ?? target?.closest('[role=tab]')?.dataset.tab;
    if (section || !location.hash) {
      restoring = true;
      const name = tabs.select(section || sections.dataset.initial, { focus: list.contains(document.activeElement) });
      tabs.responsiveSelect.select.value = name;
      if (panel && target !== panel) target.scrollIntoView();
    }
    restoring = false;
  }
  restore();
  window.addEventListener('hashchange', restore);
  window.addEventListener('popstate', restore);
  window.addEventListener('pageshow', restore);
}

// Film and program tabs are server-rendered links. Carry the row's position
// across this navigation only, leaving direct links and form errors alone.
const tabPositionKey = 'stream.dashboard.tabPosition';
function rememberTab(nav, url) {
  try {
    sessionStorage.setItem(tabPositionKey, JSON.stringify({ url, top: nav.getBoundingClientRect().top }));
  } catch { /* The link still works when storage is disabled. */ }
}

function restoreTabPosition() {
  let saved = history.state?.[tabPositionKey];
  try {
    const next = JSON.parse(sessionStorage.getItem(tabPositionKey));
    sessionStorage.removeItem(tabPositionKey);
    if (next?.url === location.href) {
      saved = next;
      // Back and reload also need enough space below a short panel.
      history.replaceState({ ...history.state, [tabPositionKey]: next }, '');
    }
  } catch { /* Leave ordinary fragment navigation available. */ }
  if (saved?.url !== location.href || !Number.isFinite(saved.top)) return;
  const card = document.getElementById(location.hash.slice(1));
  const nav = card?.querySelector('.film-navigation');
  if (!card?.open || !nav) return;

  const offset = nav.getBoundingClientRect().top - saved.top;
  // Let the browser's own fragment scroll land in the same place, even
  // when the last title switches to a panel shorter than the viewport.
  card.style.scrollMarginTop = (card.getBoundingClientRect().top - offset) + 'px';
  document.body.style.minHeight = `calc(100dvh + ${Math.ceil(scrollY + offset)}px)`;
  window.scrollBy(0, offset);
  card.addEventListener('toggle', () => {
    if (!card.open) {
      document.body.style.minHeight = '';
      card.style.scrollMarginTop = '';
    }
  });
}

for (const nav of document.querySelectorAll('.film-navigation')) {
  const current = nav.querySelector('[aria-current="page"]').href;
  nav.addEventListener('click', event => {
    const link = event.target.closest('a');
    if (!link || event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (link.href === location.href) event.preventDefault();
    else rememberTab(nav, link.href);
  });
  const control = mountResponsiveTabSelect(nav, {
    tabList: nav.querySelector('.tab-bar'), tabs: nav.querySelectorAll('a'),
    value: link => link.href, activeValue: current, label: nav.dataset.label || 'Film section',
    activate(url) {
      rememberTab(nav, url);
      location.assign(url);
    }
  });
  window.addEventListener('pageshow', () => { control.select.value = current; });
}
restoreTabPosition();
