import { settings } from './settings.js';
import { resize } from './media.js';

const stores = ['video', 'images'];
const db = new Promise((resolve, reject) => {
  const request = indexedDB.open('framehunt', 1);
  request.onupgradeneeded = () => {
    for (const mode of stores) request.result.createObjectStore(mode, { keyPath: 'id' });
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
async function query(mode, operation, type = 'readonly') {
  const transaction = (await db).transaction(mode, type);
  return new Promise((resolve, reject) => {
    const request = operation(transaction.objectStore(mode));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = transaction.onerror = () => reject(transaction.error);
  });
}
const cacheFor = mode => caches.open('framehunt-media-' + mode);
const key = id => new URL('media/' + id, document.baseURI);
export async function entries(mode) {
  return (await query(mode, store => store.getAll())).sort((a, b) => b.date - a.date);
}
export async function original(mode, entry) {
  if (entry.blob) return entry.blob;
  return (await (await cacheFor(mode)).match(key(entry.id)))?.blob();
}
let writes = Promise.resolve();
function write(operation) {
  const pending = writes.then(operation);
  writes = pending.catch(() => {});
  return pending;
}
async function removeRaw(mode, entry) {
  await query(mode, store => store.delete(entry.id), 'readwrite');
  if (!entry.blob) await (await cacheFor(mode)).delete(key(entry.id));
}
function limitFor(mode) {
  return settings[mode === 'video' ? 'videoLimit' : 'imageLimit'] * 1024 ** 2;
}
async function trimRaw(mode, reserve = 0) {
  const list = await entries(mode);
  const limit = limitFor(mode) - reserve;
  let bytes = list.reduce((sum, entry) => sum + entry.size, 0);
  for (const entry of list.reverse()) {
    if (bytes <= limit) break;
    await removeRaw(mode, entry);
    bytes -= entry.size;
  }
  return bytes;
}
export const trim = mode => write(() => trimRaw(mode));
export const remove = (mode, list) => write(async () => {
  for (const entry of list) await removeRaw(mode, entry);
});
export const clear = mode => write(async () => {
  await query(mode, store => store.clear(), 'readwrite');
  if ('caches' in globalThis) await caches.delete('framehunt-media-' + mode);
});
export const tag = (mode, entry, label) => write(() => query(mode, store => store.put({ ...entry, label }), 'readwrite'));
export async function add(mode, blob, details = {}, existing, { onThumbnail, batch } = {}) {
  let thumb = existing?.thumb;
  if (!existing) {
    try {
      thumb = await resize(blob, 320, mode === 'images' ? 'image/jpeg' : 'image/webp', { software: mode === 'images' });
    } catch (error) {
      if (mode !== 'images') throw error;
      console.warn('FrameHunt: miniatura de galería omitida', error.name);
    }
  }
  if (thumb) onThumbnail?.(thumb);
  return write(async () => {
    const entry = existing || { ...details, id: crypto.randomUUID(), date: Date.now(), size: blob.size + (thumb?.size ?? 0), thumb, type: blob.type };
    if (batch) {
      if (entry.size > limitFor(mode)) throw new Error('La imagen supera el límite de almacenamiento de la galería.');
      if (batch.bytes === undefined || batch.bytes + entry.size > limitFor(mode)) {
        batch.bytes = await trimRaw(mode, entry.size);
      }
    }
    const cache = 'caches' in globalThis ? await cacheFor(mode) : null;
    if (cache) await cache.put(key(entry.id), new Response(blob, { headers: { 'Content-Type': blob.type } }));
    try { await query(mode, store => store.put({ ...entry, blob: cache ? undefined : blob }), 'readwrite'); }
    catch (error) {
      await cache?.delete(key(entry.id));
      throw error;
    }
    if (batch) batch.bytes += entry.size;
    else await trimRaw(mode);
    return entry;
  });
}
