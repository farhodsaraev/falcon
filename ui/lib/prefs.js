// The window's small settings kept on this PC (the AI's last name, the wide view, today's counts...).
// Storage can be missing or refuse (a locked-down profile), so every use goes through one try/catch here
// and falls back to the default instead of breaking the window.
export function createPrefs(storage = () => globalThis.localStorage) {
  const store = () => { try { return typeof storage === 'function' ? storage() : storage; } catch { return null; } };
  const get = (key, fallback = null) => {
    try { const value = store()?.getItem(key); return value === null || value === undefined ? fallback : value; } catch { return fallback; }
  };
  const set = (key, value) => { try { const s = store(); if (!s) return false; s.setItem(key, String(value)); return true; } catch { return false; } };
  const remove = (key) => { try { const s = store(); if (!s) return false; s.removeItem(key); return true; } catch { return false; } };
  const getJSON = (key, fallback = null) => {
    const raw = get(key, null);
    if (raw === null) return fallback;
    try { return JSON.parse(raw); } catch { return fallback; }
  };
  const setJSON = (key, value) => { try { return set(key, JSON.stringify(value)); } catch { return false; } };
  return { get, set, remove, getJSON, setJSON };
}

export const prefs = createPrefs();
