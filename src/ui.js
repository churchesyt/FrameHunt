import * as history from './history.js';
import { settings, update } from './settings.js';
import { animationFile, decodeAnimation, isAnimated } from './decoder.js';
import { Player } from './player.js';
import { Viewer } from './viewer.js';
import { Search, engines, native, bridge, save, share } from './search.js';
import { time } from './media.js';
import { gestures } from './gestures.js';

const $ = id => document.getElementById(id);
const player = new Player($('video'), $('frame'), renderPlayer, toast);
const viewer = new Viewer($);
const search = new Search($);
let mode = 'video', page = 'home', libraryView = 'gallery', selectionMode = false;
let visible = [], thumbURLs = [], gridRevision = 0, mediaRevision = 0, importQueue = Promise.resolve();
let toastTimer, previewURL, previewRevision = 0, draggingSlider = false;
let previewTimer, makingPreview = false;
const selected = new Set();
const temporary = new WeakMap();
const date = new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' });
const videoFile = file => file.type.startsWith('video/') || /\.(mp4|webm|mov|mkv|avi|m4v|ogv|mpeg|3gp)$/i.test(file.name);
const imageFile = file => file.type.startsWith('image/') || /\.(jpe?g|png|webp|bmp|heic|heif|apng|gif|avif)$/i.test(file.name);
const extension = blob => ({ 'image/png': 'png', 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/bmp': 'bmp', 'image/heic': 'heic', 'image/heif': 'heif', 'image/avif': 'avif' })[blob.type];
const filename = (name, blob) => extension(blob) ? name.replace(/\.[^.]+$/, '') + '.' + extension(blob) : name;

function toast(message, undo) {
  clearTimeout(toastTimer);
  $('message').textContent = message;
  $('toast').hidden = false;
  $('undo').hidden = !undo;
  $('undo').onclick = undo ? action(async () => {
    $('undo').hidden = true;
    await undo();
    toast('Entrada restaurada.');
  }) : null;
  toastTimer = setTimeout(() => {
    $('toast').hidden = true;
    $('undo').onclick = null;
  }, undo ? 6500 : 4200);
}
function action(fn) {
  return async (...args) => {
    try { return await fn(...args); }
    catch (error) { if (error.name !== 'AbortError') toast(error.message); }
  };
}
function click(id, fn) { $(id).onclick = action(fn); }
function renderRecent() {
  $('recent').textContent = settings.recent.length ? 'Últimos archivos · ' + settings.recent.join(' · ') : '';
}
function remember(names) {
  update({ recent: [...new Set([...names, ...settings.recent])].slice(0, 5) });
  renderRecent();
}
function pageTo(nextMode, nextPage, view = 'gallery') {
  if (nextPage !== 'studio') {
    if ($('studio').classList.contains('is-fullscreen')) setFullscreen(false);
    player.pause();
  }
  mode = nextMode;
  page = nextPage;
  libraryView = view;
  $('library-options').open = false;
  selectionMode = false;
  selected.clear();
  for (const id of ['home', 'studio', 'library']) $(id).hidden = id !== page;
  $('video-mode').setAttribute('aria-pressed', String(mode === 'video'));
  $('images-mode').setAttribute('aria-pressed', String(mode === 'images'));
  $('filter').value = '';
  if (page === 'library') return renderLibrary();
  releaseThumbs();
}
function releaseThumbs() {
  gridRevision++;
  for (const url of thumbURLs) URL.revokeObjectURL(url);
  thumbURLs = [];
  $('grid').replaceChildren();
}
function renderPlayer() {
  const { duration, position, frame, timeline, playing, a, b } = player;
  $('position').max = Number.isFinite(duration) ? duration : 0;
  if (!draggingSlider) $('position').value = position;
  paintProgress();
  $('counter').textContent = time(position) + ' / ' + time(duration) + ' · Cuadro ' +
    (frame < 0 ? '—' : frame + 1) + ' / ' + (timeline?.length || '—') +
    (a == null ? '' : ' · A ' + time(a)) + (b == null ? '' : ' · B ' + time(b));
  $('play').textContent = playing ? 'Ⅱ' : '▶';
  $('play').setAttribute('aria-label', playing ? 'Pausar' : 'Reproducir');
  const portrait = player.kind === 'video' ? $('video').videoHeight > $('video').videoWidth
    : player.kind && $('frame').height > $('frame').width;
  $('stage').toggleAttribute('data-portrait', Boolean(portrait));
  $('recover-video').hidden = !player.problem;
  $('recover-video').disabled = Boolean(player.recovering);
  for (const button of document.querySelectorAll('[data-step]')) button.disabled = !timeline?.length;
  $('export').hidden = !player.frames;
}
function paintProgress() {
  const slider = $('position');
  const ratio = Number(slider.value) / Number(slider.max);
  slider.style.setProperty('--progress', Number.isFinite(ratio) ? Math.min(ratio, 1) * 100 + '%' : '0%');
}
function setControlsHidden(hidden) {
  $('studio').classList.toggle('controls-hidden', hidden);
  $('player-panel').hidden = hidden;
  $('toggle-controls').textContent = hidden ? 'Mostrar controles' : 'Ocultar controles';
  $('toggle-controls').setAttribute('aria-expanded', String(!hidden));
}
function fullscreenLayout(enabled) {
  $('studio').classList.toggle('is-fullscreen', enabled);
  document.documentElement.classList.toggle('player-fullscreen', enabled);
  const toggle = $('fullscreen');
  toggle.textContent = enabled ? 'Salir de pantalla completa' : 'Pantalla completa';
  toggle.setAttribute('aria-pressed', String(enabled));
  $('toggle-controls').hidden = !enabled;
  setControlsHidden(false);
}
function setFullscreen(enabled) {
  fullscreenLayout(enabled);
  if (native) {
    bridge.fullscreen({ enabled }).catch(() => {});
  } else if (enabled) {
    document.documentElement.requestFullscreen?.().catch(() => {});
  } else if (document.fullscreenElement === document.documentElement) {
    document.exitFullscreen().catch(() => {});
  }
}
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement && $('studio').classList.contains('is-fullscreen')) fullscreenLayout(false);
});
async function openMedia(file) {
  if (!videoFile(file) && !await isAnimated(file)) {
    throw new Error('Para fotos o imágenes estáticas, usa «Agregar imágenes».');
  }
  const revision = ++mediaRevision;
  player.reset();
  await pageTo('video', 'studio');
  $('media-name').textContent = 'Abriendo ' + file.name + '…';
  try {
    const frames = animationFile(file) ? await decodeAnimation(file) : null;
    if (revision !== mediaRevision) {
      frames?.close?.();
      return;
    }
    if (!frames && imageFile(file)) {
      throw new Error('El archivo no contiene una animación compatible.');
    }
    await player.open(file, frames, temporary.get(file));
    if (revision !== mediaRevision) return;
    $('media-name').textContent = file.name;
    $('media-name').title = file.name;
    resetZoom();
    remember([file.name]);
  } catch (error) {
    temporary.get(file)?.();
    if (revision !== mediaRevision) return;
    player.reset();
    await pageTo('video', 'home');
    throw new Error(error.message + (/\.(mkv|avi|mov)$/i.test(file.name) ? ' Puedes convertirlo a MP4 H.264.' : ''));
  }
}
async function addImages(files, total, failed) {
  const added = [], batch = {};
  let navigation, count = 0;
  const preview = $('import-preview');
  let previewSrc;
  const status = $('import-status');
  try {
    for await (const file of files) {
      if (++count === 1 && (page !== 'library' || mode !== 'images')) navigation = pageTo('images', 'library');
      status.hidden = false;
      status.textContent = 'Agregando imagen ' + count + ' de ' + total + '…';
      try {
        if (!imageFile(file)) throw new Error();
        await history.add('images', file, { name: file.name, kind: 'image' }, undefined, {
          batch,
          onThumbnail(thumb) {
            if (previewSrc) URL.revokeObjectURL(previewSrc);
            previewSrc = URL.createObjectURL(thumb);
            preview.src = previewSrc;
            preview.hidden = false;
          }
        });
        added.push(file.name);
      } catch (error) {
        console.warn('FrameHunt: error al guardar imagen de galería', error.name);
        failed.push(file.name);
      }
    }
  } finally {
    try {
      await navigation;
      if (added.length) {
        await history.trim('images');
        remember(added);
        await renderLibrary();
      }
    } finally {
      status.hidden = preview.hidden = true;
      preview.removeAttribute('src');
      if (previewSrc) URL.revokeObjectURL(previewSrc);
    }
  }
  if (failed.length) toast('No se pudieron agregar: ' + failed.join(', ') + '. Verifica el formato o el almacenamiento.');
}
function importFiles(files, hint, read = file => file) {
  const pending = importQueue.then(async () => {
    let video, skipped = false;
    const failed = [];
    async function* images() {
      for (const item of files) {
        try {
          if (read === nativeFile && video && videoFile(item)) {
            await bridge.release({ path: item.path });
            skipped = true;
            continue;
          }
          const file = await read(item);
          if (videoFile(file) || (hint !== 'images' && await isAnimated(file))) {
            if (video) {
              temporary.get(file)?.();
              skipped = true;
            } else video = file;
          } else if (imageFile(file)) yield file;
          else failed.push(file.name);
        } catch { failed.push(item.name); }
      }
    }
    await addImages(images(), files.length, failed);
    if (video) {
      await openMedia(video);
      if (skipped && !failed.length) toast('Se abrió el primer video del envío.');
    }
  });
  importQueue = pending.catch(() => {});
  return pending;
}
function hidePreview() {
  clearTimeout(previewTimer);
  draggingSlider = false;
  previewRevision++;
  $('preview').hidden = true;
  if (previewURL) URL.revokeObjectURL(previewURL);
  previewURL = null;
}
const slider = $('position');
slider.onpointerdown = () => { draggingSlider = true; player.pause(); };
function schedulePreview() {
  clearTimeout(previewTimer);
  if (!draggingSlider || makingPreview || !player.duration || player.problem) return;
  previewTimer = setTimeout(async () => {
    const revision = previewRevision;
    makingPreview = true;
    try {
      const thumb = await player.capture('image/webp', 0.5, 180);
      if (!draggingSlider || revision !== previewRevision) return;
      if (previewURL) URL.revokeObjectURL(previewURL);
      previewURL = URL.createObjectURL(thumb);
      $('preview').src = previewURL;
      $('preview').style.left = 'clamp(0px,' + (100 * Number(slider.value) / player.duration) + '% - 3.5rem, 100% - 7rem)';
      $('preview').hidden = false;
    } catch {
      $('preview').hidden = true;
    } finally {
      makingPreview = false;
      if (revision !== previewRevision) schedulePreview();
    }
  }, 80);
}
slider.oninput = action(async () => {
  paintProgress();
  previewRevision++;
  await player.seek(Number(slider.value));
  schedulePreview();
});
slider.onchange = slider.onpointercancel = hidePreview;
window.addEventListener('pointerup', hidePreview);
const currentFrame = () => player.capture(settings.format, settings.quality);
const searchFrame = () => {
  if (!player.kind) return;
  player.pause();
  const prepared = player.capture('image/jpeg', 0.85, 1600);
  prepared.catch(() => {});
  search.show([() => prepared], { prepared: true });
};
const resetZoom = gestures($('stage'), () => $('media-layer'), {
  tap: action(() => { if (page === 'studio' && player.kind && !document.querySelector('dialog[open]')) return player.toggle(); }),
  double: action(delta => player.step(delta)),
  hold: action(searchFrame),
  scrub: action(delta => { player.pause(); return player.seek(player.position + delta * player.duration); })
});
click('reset-zoom', resetZoom);
click('fullscreen', () => {
  if (player.kind) setFullscreen(!$('studio').classList.contains('is-fullscreen'));
});
click('toggle-controls', () => setControlsHidden(!$('player-panel').hidden));
click('frame-search', searchFrame);
click('capture', async () => {
  player.pause();
  const blob = await currentFrame();
  const frame = player.frame;
  await history.add('video', blob, { name: player.name, position: player.kind === 'video' ? player.presented : player.position, frame: frame < 0 ? null : frame + 1, kind: 'frame' });
  toast('Cuadro guardado en el historial.');
});
click('play', () => player.toggle());
click('recover-video', () => player.recover());
$('speed').onchange = () => {
  if (!player.changeSpeed(Number($('speed').value))) {
    $('speed').value = String(player.video.playbackRate).replace(/^0\./, '.');
    player.speed = player.video.playbackRate;
    toast('Este reproductor no admite esa velocidad.');
  }
};
for (const button of document.querySelectorAll('[data-step]')) button.onclick = action(() => player.step(Number(button.dataset.step)));
for (const button of document.querySelectorAll('[data-position]')) button.onclick = action(() => {
  player.pause();
  const frame = button.dataset.position === 'start' ? 0 : player.timeline.length - 1;
  return player.seek(player.timeline[frame] ?? (frame === 0 ? 0 : player.duration), player.timeline.length ? frame : undefined);
});
click('point-a', () => { player.a = player.position; if (player.b <= player.a) player.b = null; renderPlayer(); });
click('point-b', () => {
  if (player.a == null || player.position <= player.a) throw new Error('Marca A y elige un punto B posterior.');
  player.b = player.position;
  renderPlayer();
});
click('clear-loop', () => { player.a = player.b = null; renderPlayer(); });
click('zip', async () => save(await player.exportFrames(false), player.name + '-cuadros.zip'));
click('zip-range', async () => save(await player.exportFrames(true), player.name + '-tramo.zip'));
click('animation-range', async () => save(await player.exportAnimation(), player.name + '-tramo.apng'));

async function load(store, entry) {
  const blob = await history.original(store, entry);
  if (!blob) throw new Error('La imagen original ya no está disponible.');
  return blob;
}
function searchEntries(store, list) { search.show(list.map(entry => () => load(store, entry))); }
function button(label, fn, className = '') {
  return Object.assign(document.createElement('button'), { textContent: label, onclick: action(fn), className });
}
async function deleteEntries(store, list) {
  if (!list.length) return;
  const [entry] = list;
  const original = list.length === 1 ? await history.original(store, entry) : null;
  await history.remove(store, list);
  for (const entry of list) selected.delete(entry.id);
  await renderLibrary();
  toast(list.length === 1 ? 'Entrada eliminada.' : list.length + ' entradas eliminadas.', original ? async () => {
    await history.add(store, original, {}, entry);
    await renderLibrary();
  } : undefined);
}
async function view(store, entry) { await viewer.open(store, entry, await load(store, entry)); }
function toggleSelection(entry) {
  if (selected.has(entry.id)) selected.delete(entry.id);
  else selected.add(entry.id);
  renderSelection();
}
function renderSelection() {
  $('select-mode').setAttribute('aria-pressed', String(selectionMode));
  $('select-mode').textContent = selectionMode ? 'Salir de selección' : 'Seleccionar';
  $('batch-tools').hidden = !selectionMode;
  $('search-selected').disabled = $('delete-selected').disabled = selected.size === 0;
  for (const card of $('grid').children) {
    const marked = selected.has(card.dataset.id);
    card.dataset.selected = marked;
    card.firstElementChild.setAttribute('aria-pressed', String(marked));
  }
}
async function renderLibrary() {
  if (page !== 'library') return;
  const revision = ++gridRevision;
  const store = mode;
  const list = await history.entries(store);
  if (revision !== gridRevision) return;
  const scroll = window.scrollY;
  releaseThumbs();
  const gallery = store === 'images' && libraryView === 'gallery';
  $('library-title').textContent = store === 'video' ? 'Historial de Video/GIF' : gallery ? 'Galería' : 'Historial de Imágenes';
  $('library-switch').hidden = $('library-import').hidden = $('tag-filter').hidden = store !== 'images';
  $('library-switch').textContent = gallery ? 'Historial de Imágenes' : 'Galería';
  const filter = $('filter');
  const chosen = filter.value;
  filter.replaceChildren(new Option('Todas', ''));
  const labels = [...new Set(list.map(entry => entry.label).filter(Boolean))].sort();
  for (const label of labels) filter.add(new Option(label, label));
  filter.value = labels.includes(chosen) ? chosen : '';
  visible = list.filter(entry => !filter.value || entry.label === filter.value);
  $('library-toolbar').hidden = !list.length;
  $('select-mode').disabled = !visible.length;
  $('library-count').textContent = visible.length + (visible.length === 1 ? ' archivo' : ' archivos');
  $('empty').textContent = list.length ? 'No hay archivos en esta colección.' : store === 'video'
    ? 'Tus capturas de video aparecerán aquí.' : 'Agrega imágenes para tenerlas a mano.';
  const visibleIDs = new Set(visible.map(entry => entry.id));
  for (const id of selected) if (!visibleIDs.has(id)) selected.delete(id);
  if (!visible.length) selectionMode = false;
  $('empty').hidden = visible.length > 0;
  for (const entry of visible) {
    const card = Object.assign(document.createElement('article'), { className: 'card' });
    card.dataset.id = entry.id;
    let hold, held = false;
    const thumb = button('', () => {
      if (held) { held = false; return; }
      return selectionMode ? toggleSelection(entry) : view(store, entry);
    }, 'thumb');
    thumb.setAttribute('aria-label', entry.name);
    thumb.onpointerdown = () => {
      held = false;
      hold = setTimeout(() => { held = true; selectionMode = true; toggleSelection(entry); }, 550);
    };
    thumb.oncontextmenu = event => event.preventDefault();
    thumb.onpointerup = thumb.onpointerleave = thumb.onpointercancel = () => clearTimeout(hold);
    if (entry.thumb) {
      const url = URL.createObjectURL(entry.thumb);
      thumbURLs.push(url);
      thumb.append(Object.assign(document.createElement('img'), { src: url, loading: 'lazy', alt: '' }));
    } else {
      thumb.textContent = 'Sin vista previa';
    }
    const title = Object.assign(document.createElement('strong'), { textContent: entry.name });
    const origin = entry.kind === 'frame' ? ' · ' + time(entry.position) + ' · Cuadro ' + (entry.frame ?? '—') : entry.kind === 'crop' ? ' · Recorte' : '';
    const info = Object.assign(document.createElement('div'), { className: 'meta', textContent: date.format(entry.date) + origin + (entry.label ? ' · ' + entry.label : '') });
    const actions = Object.assign(document.createElement('div'), { className: 'card-actions' });
    actions.append(button('Buscar', () => searchEntries(store, [entry])), button('Eliminar', () => deleteEntries(store, [entry])));
    card.append(thumb, title, info, actions);
    $('grid').append(card);
  }
  renderSelection();
  window.scrollTo({ top: scroll, behavior: 'instant' });
}
click('select-mode', () => { selectionMode = !selectionMode; selected.clear(); renderSelection(); });
click('select-all', () => { for (const entry of visible) selected.add(entry.id); renderSelection(); });
click('search-selected', () => searchEntries(mode, visible.filter(entry => selected.has(entry.id))));
click('delete-selected', () => deleteEntries(mode, visible.filter(entry => selected.has(entry.id))));
click('clear-library', async () => {
  $('library-options').open = false;
  if (!confirm('¿Vaciar el historial de ' + (mode === 'video' ? 'Video/GIF' : 'Imágenes') + '?')) return;
  await history.clear(mode);
  selected.clear();
  await renderLibrary();
});
$('filter').onchange = action(renderLibrary);
click('library-switch', () => pageTo('images', 'library', libraryView === 'gallery' ? 'history' : 'gallery'));
function back() {
  const dialog = [...document.querySelectorAll('dialog[open]')].at(-1);
  if (dialog) return dialog.close();
  if ($('studio').classList.contains('is-fullscreen')) return setFullscreen(false);
  if (page === 'library' && selectionMode) {
    selectionMode = false;
    selected.clear();
    return renderSelection();
  }
  if (page === 'library' && $('library-options').open) {
    $('library-options').open = false;
    return;
  }
  if (page === 'library' && mode === 'images' && libraryView === 'history') return pageTo('images', 'library');
  if (page === 'library' && mode === 'video' && player.kind) return pageTo('video', 'studio');
  if (page !== 'home') return pageTo('video', 'home');
}
click('library-back', back);
window.addEventListener('framehunt-back', action(back));
click('video-mode', () => pageTo('video', player.kind ? 'studio' : 'home'));
click('images-mode', () => pageTo('images', 'library'));
click('back-home', () => pageTo('video', 'home'));
click('gallery-link', () => pageTo('images', 'library'));
for (const id of ['history-video', 'studio-history']) click(id, () => pageTo('video', 'library', 'history'));
for (const id of ['open-video', 'replace-video']) $(id).onclick = () => $('video-input').click();
$('open-animation').onclick = () => $('animation-input').click();
for (const id of ['open-images', 'library-add']) $(id).onclick = () => $('images-input').click();
for (const id of ['video-input', 'animation-input']) {
  $(id).onchange = action(({ target }) => {
    const file = target.files[0];
    target.value = '';
    if (file) return openMedia(file);
  });
}
$('images-input').onchange = action(({ target }) => {
  const files = [...target.files];
  target.value = '';
  return importFiles(files, 'images');
});
$('image-tag').onchange = action(async () => {
  viewer.entry.label = $('image-tag').value.trim();
  await history.tag(viewer.mode, viewer.entry, viewer.entry.label);
  await renderLibrary();
});
async function retainCrop() {
  const blob = await viewer.cropBlob();
  await history.add('images', blob, { name: viewer.entry.name, label: viewer.entry.label, kind: 'crop' });
  await renderLibrary();
  viewer.cropMode(false);
  return blob;
}
click('apply-crop', async () => { await retainCrop(); toast('Recorte guardado en Imágenes.'); });
click('search-crop', () => search.show([() => retainCrop()]));
click('image-search', () => search.show([() => viewer.current()]));
click('image-share', async () => { const blob = await viewer.current(); await share(blob, filename(viewer.entry.name, blob)); });
click('image-save', async () => { const blob = await viewer.current(); await save(blob, filename(viewer.entry.name, blob)); });
click('image-transfer', async () => {
  const target = viewer.mode === 'video' ? 'images' : 'video';
  const blob = await viewer.current();
  await history.add(target, blob, { name: viewer.entry.name, kind: 'image' });
  toast(target === 'images' ? 'Imagen enviada a la galería.' : 'Imagen enviada al historial de Video/GIF.');
});
click('image-delete', () => { $('viewer').close(); return deleteEntries(viewer.mode, [viewer.entry]); });
$('viewer').addEventListener('close', () => {
  if (!$('viewer').open) {
    viewer.blob = viewer.entry = null;
    viewer.surface.width = viewer.surface.height = 1;
  }
});

document.addEventListener('paste', action(event => {
  if (event.target.closest?.('input,textarea')) return;
  const files = [...(event.clipboardData?.files || [])];
  if (!files.length) return;
  event.preventDefault();
  return importFiles(files, 'images');
}));
async function pasteImage() {
  if (native) return importFiles([await nativeFile(await bridge.paste())], 'images');
  if (!navigator.clipboard?.read) throw new Error('Usa Ctrl+V o comparte la imagen con FrameHunt.');
  const files = [];
  for (const item of await navigator.clipboard.read()) {
    const type = item.types.find(value => value.startsWith('image/'));
    if (type) files.push(new File([await item.getType(type)], 'Portapapeles.' + type.split('/')[1], { type }));
  }
  if (!files.length) throw new Error('El portapapeles no contiene imágenes.');
  await importFiles(files, 'images');
}
click('paste', pasteImage);
click('library-paste', pasteImage);
document.addEventListener('dragover', event => {
  if (event.dataTransfer.types.includes('Files')) {
    event.preventDefault();
    document.body.classList.add('dragging');
  }
});
document.addEventListener('dragleave', event => { if (!event.relatedTarget) document.body.classList.remove('dragging'); });
document.addEventListener('drop', action(event => {
  event.preventDefault();
  document.body.classList.remove('dragging');
  return importFiles([...event.dataTransfer.files], mode);
}));
document.addEventListener('keydown', action(event => {
  if (event.key === 'Escape' && $('studio').classList.contains('is-fullscreen') && !document.querySelector('dialog[open]')) {
    event.preventDefault();
    return setFullscreen(false);
  }
  if (page !== 'studio' || event.target.closest?.('input,button,select,textarea') || document.querySelector('dialog[open]') || event.ctrlKey || event.metaKey || event.altKey) return;
  const handlers = { ' ': () => player.toggle(), ArrowLeft: () => player.step(event.shiftKey ? -10 : -1), ArrowRight: () => player.step(event.shiftKey ? 10 : 1), c: () => $('capture').click(), s: searchFrame };
  const handler = handlers[event.key.toLowerCase()] || handlers[event.key];
  if (handler) { event.preventDefault(); return handler(); }
}));
for (const closer of document.querySelectorAll('[data-close]')) closer.onclick = () => $(closer.dataset.close).close();
const form = $('settings-form');
for (const item of [...engines, { id: 'all', name: 'Buscar en todos' }]) form.elements.engine.add(new Option(item.name, item.id));
click('settings-open', () => {
  for (const input of form.elements) if (input.name) input.value = settings[input.name];
  $('settings').showModal();
});
form.onsubmit = action(async event => {
  event.preventDefault();
  const values = Object.fromEntries(new FormData(form));
  for (const key of ['quality', 'videoLimit', 'imageLimit']) values[key] = Number(values[key]);
  update(values);
  $('settings').close();
  await Promise.all([history.trim('video'), history.trim('images')]);
  await renderLibrary();
});

async function nativeFile(item) {
  try {
    const response = await fetch(window.Capacitor.convertFileSrc(item.path));
    if (!response.ok) throw new Error('No se pudo abrir el archivo compartido.');
    if (videoFile(item) && navigator.storage?.getDirectory && response.body) {
      const root = await navigator.storage.getDirectory();
      const directory = await root.getDirectoryHandle('framehunt-shared-video', { create: true });
      const id = crypto.randomUUID();
      const handle = await directory.getFileHandle(id, { create: true });
      const release = () => { directory.removeEntry(id).catch(() => {}); };
      try {
        await response.body.pipeTo(await handle.createWritable());
        const diskFile = await handle.getFile();
        if (!diskFile.size) throw new Error('El archivo compartido está vacío.');
        const file = new File([diskFile], item.name, { type: item.type });
        temporary.set(file, release);
        return file;
      } catch (error) {
        release();
        throw error;
      }
    }
    const blob = await response.blob();
    if (!blob.size) throw new Error('El archivo compartido está vacío.');
    return new File([blob], item.name, { type: item.type });
  } finally { await bridge.release({ path: item.path }); }
}
async function inbox() {
  if (native) {
    const drain = action(async (event) => {
      const { files } = await bridge.inbox();
      await importFiles(files, undefined, nativeFile);
      if (event?.errors?.length) toast('No se pudo leer uno de los archivos compartidos.');
    });
    await bridge.addListener('incoming', drain);
    await drain();
    return;
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(error => toast(error.message));
  const params = new URLSearchParams(location.search);
  const id = params.get('share');
  if (!id || !/^[\da-f-]{36}$/i.test(id)) return;
  const cache = await caches.open('framehunt-inbox');
  const files = [];
  for (let i = 0; i < Math.min(1000, Number(params.get('count'))); i++) {
    const key = new URL('inbox/' + id + '/' + i, document.baseURI).href;
    const response = await cache.match(key);
    if (!response) continue;
    files.push(new File([await response.blob()], decodeURIComponent(response.headers.get('X-Filename')), { type: response.headers.get('Content-Type') }));
    await cache.delete(key);
  }
  window.history.replaceState(null, '', location.pathname);
  await importFiles(files);
}
update({});
renderRecent();
action(inbox)();
