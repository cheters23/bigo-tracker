// Big O Tracker: storage on the phone (IndexedDB for players and hands, localStorage for the table setup).
(function (root) {
  'use strict';
  const DB_NAME = 'bigo-tracker';
  let dbp = null;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('players')) db.createObjectStore('players', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('hands')) db.createObjectStore('hands', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbp;
  }

  async function tx(store, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const s = t.objectStore(store);
      let out;
      Promise.resolve(fn(s)).then((v) => { out = v; });
      t.oncomplete = () => resolve(out);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }

  function getAll(store) {
    return tx(store, 'readonly', (s) => new Promise((res) => { const r = s.getAll(); r.onsuccess = () => res(r.result); }));
  }
  function put(store, obj) { return tx(store, 'readwrite', (s) => { s.put(obj); }); }
  function putMany(store, list) { return tx(store, 'readwrite', (s) => { list.forEach((o) => s.put(o)); }); }
  function del(store, id) { return tx(store, 'readwrite', (s) => { s.delete(id); }); }

  function loadLocal(key, fallback) {
    try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; }
  }
  function saveLocal(key, value) {
    if (value === null || value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  }

  root.DB = { getAll, put, putMany, del, loadLocal, saveLocal };
})(globalThis);
