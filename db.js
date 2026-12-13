// Big O Tracker: storage on the phone (IndexedDB for players and hands, localStorage for the table setup).
(function (root) {
  'use strict';
  // Players and hands live in one database, photos in another. Neither ever needs a version
  // upgrade, so an older copy of the app left open (a Chrome tab, or the installed app in the
  // background) can never block a newer one from starting.
  const DB_NAME = 'bigo-tracker';
  const PHOTO_DB = 'bigo-tracker-photos';
  const dbs = {};

  function openDb(name, setup) {
    if (dbs[name]) return dbs[name];
    dbs[name] = new Promise((resolve, reject) => {
      // No version number: open whatever version is on the phone (a new database starts at 1).
      const req = indexedDB.open(name);
      req.onupgradeneeded = () => setup(req.result);
      req.onsuccess = () => {
        const db = req.result;
        // If a future version ever needs to upgrade, let go so it isn't blocked.
        db.onversionchange = () => { db.close(); location.reload(); };
        resolve(db);
      };
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('blocked by another open copy of the app'));
    });
    return dbs[name];
  }

  function openMain() {
    return openDb(DB_NAME, (db) => {
      if (!db.objectStoreNames.contains('players')) db.createObjectStore('players', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('hands')) db.createObjectStore('hands', { keyPath: 'id' });
    });
  }
  function openPhotos() {
    return openDb(PHOTO_DB, (db) => {
      if (!db.objectStoreNames.contains('photos')) {
        const ps = db.createObjectStore('photos', { keyPath: 'id' });
        ps.createIndex('handId', 'handId');
      }
    });
  }
  function open(store) { return store === 'photos' ? openPhotos() : openMain(); }

  // Version 1.1 kept photos inside the main database. Move any found there to the photo database.
  async function movePhotos() {
    const main = await openMain();
    if (!main.objectStoreNames.contains('photos')) return 0;
    const list = await new Promise((res) => {
      const r = main.transaction('photos', 'readonly').objectStore('photos').getAll();
      r.onsuccess = () => res(r.result); r.onerror = () => res([]);
    });
    if (!list.length) return 0;
    const have = new Set((await photoIndex()).map((p) => p.id));
    const todo = list.filter((p) => !have.has(p.id));
    if (todo.length) await putMany('photos', todo);
    return todo.length;
  }

  async function tx(store, mode, fn) {
    const db = await open(store);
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

  // Photos are kept apart from hands so the hand list stays small and fast.
  function photosForHand(handId) {
    return tx('photos', 'readonly', (s) => new Promise((res) => {
      const r = s.index('handId').getAll(handId); r.onsuccess = () => res(r.result);
    }));
  }
  // Photo info without the picture itself (for counting and clearing).
  function photoIndex() {
    return tx('photos', 'readonly', (s) => new Promise((res) => {
      const out = []; const r = s.openCursor();
      r.onsuccess = () => {
        const c = r.result;
        if (!c) return res(out);
        const v = c.value; out.push({ id: v.id, handId: v.handId, date: v.date, size: v.blob ? v.blob.size : 0 });
        c.continue();
      };
    }));
  }
  function delMany(store, ids) { return tx(store, 'readwrite', (s) => { ids.forEach((id) => s.delete(id)); }); }

  function loadLocal(key, fallback) {
    try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; }
  }
  function saveLocal(key, value) {
    if (value === null || value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  }

  root.DB = { movePhotos, getAll, put, putMany, del, delMany, photosForHand, photoIndex, loadLocal, saveLocal };
})(globalThis);
