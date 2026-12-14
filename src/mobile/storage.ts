import type { TreeWork } from './model';

function transaction(action: 'read' | 'write' | 'clear', work?: TreeWork) {
  return new Promise<unknown>((resolve, reject) => {
    const open = indexedDB.open('christmas-tree-mobile', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('drafts');
    let blocked = false;
    open.onblocked = () => { blocked = true; reject(); };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        if (blocked) return;
        const tx = db.transaction('drafts', action === 'read' ? 'readonly' : 'readwrite');
        const store = tx.objectStore('drafts');
        const request = action === 'read' ? store.get('current') :
          action === 'write' ? store.put(work, 'current') : store.delete('current');
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error);
      } catch (error) { reject(error); }
      finally { db.close(); }
    };
  });
}

let tail = Promise.resolve();
export function draft(...args: Parameters<typeof transaction>) {
  const next = tail.then(() => transaction(...args));
  tail = next.then(() => {}, () => {});
  return next;
}
