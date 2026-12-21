// Laptop/desktop collapse preference for the teacher side panel. It lives on <html> so the
// layout CSS, every teacher page, and the loading skeleton agree without a flash.
const KEY = 'teacher-sidebar-collapsed';

export function isSidebarCollapsed() {
  return document.documentElement.dataset.sidebar === 'collapsed';
}

export function setSidebarCollapsed(collapsed) {
  document.documentElement.dataset.sidebar = collapsed ? 'collapsed' : 'expanded';
  try { localStorage.setItem(KEY, String(collapsed)); }
  catch { /* Storage can be unavailable; the panel still works for this visit. */ }
}

let saved = false;
try { saved = localStorage.getItem(KEY) === 'true'; }
catch { /* Start expanded. */ }
document.documentElement.dataset.sidebar = saved ? 'collapsed' : 'expanded';
