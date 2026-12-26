// Fall back to tab-local UI signals when browser storage is unavailable.
const memory = new Map();
let persistent = true;

export default {
  getItem(key) {
    if (persistent) {
      try { return window.localStorage.getItem(key); }
      catch { persistent = false; }
    }
    return memory.get(key) ?? null;
  },
  setItem(key, value) {
    if (persistent) {
      try { window.localStorage.setItem(key, value); return; }
      catch { persistent = false; }
    }
    memory.set(key, value);
  },
  removeItem(key) {
    memory.delete(key);
    // A full store can reject writes and still allow removal on logout.
    try { window.localStorage.removeItem(key); }
    catch { persistent = false; }
  },
};
