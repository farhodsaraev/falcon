// Adapted from Nod src/web/hooks/use-app-state.ts (Apache-2.0); changed: the one-save-in-flight pattern rewritten for Falcon's chat history without React
// Keep a copy in memory and send snapshots to Falcon's local server. At most one save is in flight: changes
// made meanwhile are sent as one more snapshot, taken when that save ends, so a long answer never queues
// many whole-history uploads.
export function createChats(storage, makeId = () => crypto.randomUUID(), report = () => {}) {
  let chats = [];
  let active = makeId();
  let running = null;
  let changed = false;
  const run = async () => {
    while (changed) {
      changed = false;
      const snapshot = JSON.parse(JSON.stringify(chats));
      try { await storage.save(snapshot); report(''); } catch { report('Chats could not be saved. Check disk space and try again.'); }
    }
    running = null;
  };
  const save = () => {
    changed = true;
    if (!running) running = run();
    return running;
  };
  return {
    // An unusable history leaves an empty one in memory, so Falcon keeps working.
    async load() { const loaded = await storage.load(); if (!Array.isArray(loaded)) throw new Error('Invalid history'); chats = loaded; },
    id: () => active,
    list: () => [...chats].reverse().sort((a, b) => b.date.localeCompare(a.date)),
    current: () => chats.find((c) => c.id === active),
    select: (id) => { if (chats.some((c) => c.id === id)) active = id; },
    newChat: () => { active = makeId(); },
    remove: (id) => { chats = chats.filter((c) => c.id !== id); if (active === id) active = makeId(); save(); },
    question: (text) => {
      if (!text) return;
      let chat = chats.find((c) => c.id === active);
      if (!chat) { chat = { id: active, date: new Date().toISOString(), title: text.trim().slice(0, 45), exchanges: [] }; chats.push(chat); }
      chat.exchanges.push({ question: text, answer: '' }); save();
    },
    answer: (text, extra = {}) => { const exchange = chats.find((c) => c.id === active)?.exchanges.at(-1); if (exchange) { Object.assign(exchange, { answer: text }, extra); save(); } },
    media: (chatId, index, items, text) => { const exchange = chats.find((c) => c.id === chatId)?.exchanges[index]; if (exchange) { exchange.media = [...(exchange.media || []), ...items]; if (text) exchange.mediaText = text; save(); } },
    // An approval card, kept on the latest exchange of its chat with its final state (older histories have
    // none, and load as before). Returns false when that chat has nothing asked in it yet.
    card: (chatId, record) => {
      const exchange = chats.find((c) => c.id === chatId)?.exchanges.at(-1);
      if (!exchange || !record?.id) return false;
      const list = Array.isArray(exchange.approvals) ? exchange.approvals : (exchange.approvals = []);
      const at = list.findIndex((r) => r.id === record.id);
      if (at >= 0) list[at] = { ...list[at], ...record }; else list.push({ ...record });
      save();
      return true;
    },
    // A card's later news (answered, expired, may have run), wherever it is kept; `patch` left out only reads it.
    cardUpdate: (id, patch) => {
      for (const chat of chats) for (const exchange of chat.exchanges || []) {
        const record = Array.isArray(exchange.approvals) && exchange.approvals.find((r) => r.id === id);
        if (record) { if (patch) { Object.assign(record, patch); save(); } return { ...record }; }
      }
      return null;
    },
    // Resolves once the last write has finished.
    flush: () => running || Promise.resolve(),
  };
}
