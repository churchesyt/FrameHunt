import { Capacitor, registerPlugin } from '@capacitor/core';
import { resize, saveFile, time } from './media.js';
import { settings } from './settings.js';

export const native = Capacitor.isNativePlatform();
export const bridge = registerPlugin('FrameShare');
const yandexUpload = 'https://yandex.ru/images-apphost/image-download?cbird=37&images_avatars_size=preview&images_avatars_namespace=images-cbir';
export const engines = [
  { id: 'lens', name: 'Google Lens', url: 'https://lens.google.com/', action: 'https://lens.google.com/v3/upload', field: 'encoded_image', package: 'com.google.android.googlequicksearchbox' },
  { id: 'bing', name: 'Bing Visual Search', url: 'https://www.bing.com/visualsearch', action: 'https://www.bing.com/images/search?view=detailv2&iss=sbiupload&FORM=SBIVSP&sbisrc=ImgPicker&idpbck=1', field: 'imageBin', base64: true, package: 'com.microsoft.bing' },
  { id: 'yandex', name: 'Yandex Images', url: 'https://yandex.ru/images/search?rpt=imageview' },
  { id: 'tineye', name: 'TinEye', url: 'https://tineye.com/', manualUpload: true },
  { id: 'baidu', name: 'Baidu Images', url: 'https://graph.baidu.com/pcpage/index?tpl_from=pc', manualUpload: true },
  { id: 'sauce', name: 'SauceNAO', url: 'https://saucenao.com/', action: 'https://saucenao.com/search.php', field: 'file' },
  { id: 'iqdb', name: 'IQDB', url: 'https://iqdb.org/', action: 'https://iqdb.org/', field: 'file' },
  { id: 'trace', name: 'trace.moe', url: 'https://trace.moe/' },
];
export function dataURL(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
export async function share(blob, name) {
  if (native) return bridge.send({ data: await dataURL(blob), name, chooser: true });
  const files = [new File([blob], name, { type: blob.type })];
  if (navigator.canShare?.({ files })) return navigator.share({ files });
  saveFile(blob, name);
}
export async function save(blob, name) {
  if (native && blob.type === 'application/zip') {
    const id = crypto.randomUUID();
    try {
      for (let start = 0; start < blob.size; start += 262144) {
        const chunk = blob.slice(start, start + 262144, blob.type);
        await bridge.appendExport({ id, data: await dataURL(chunk) });
      }
      return await bridge.saveExport({ id, name });
    } finally { await bridge.releaseExport({ id }); }
  }
  if (native) return bridge.save({ data: await dataURL(blob), name });
  saveFile(blob, name);
}
function post(tab, engine, image, extra = {}) {
  const document = tab.document;
  const form = Object.assign(document.createElement('form'), { method: 'POST', action: engine.action, enctype: 'multipart/form-data' });
  if (!engine.base64) {
    const input = Object.assign(document.createElement('input'), { type: 'file', name: engine.field });
    const transfer = new DataTransfer();
    transfer.items.add(new File([image], 'framehunt.jpg', { type: image.type }));
    input.files = transfer.files;
    form.append(input);
  }
  for (const [name, value] of Object.entries(extra)) {
    form.append(Object.assign(document.createElement('input'), { type: 'hidden', name, value }));
  }
  document.body.append(form);
  form.submit();
}
export class Search {
  constructor($) {
    this.$ = $;
    this.dialog = $('search-sheet');
    for (const engine of [...engines, { id: 'all', name: 'Buscar en todos' }]) {
      const button = Object.assign(document.createElement('button'), { textContent: engine.name });
      button.dataset.engine = engine.id;
      button.classList.toggle('primary', engine.id === 'lens');
      button.onclick = () => this.start(engine.id);
      $('engines').append(button);
    }
    $('next-search').onclick = () => this.run();
    $('cancel-search').onclick = () => this.stop();
    $('other-engines').onclick = () => this.showEngines();
    this.dialog.addEventListener('close', () => { if (!this.dialog.open) this.stop(); });
  }
  show(loaders, { prepared = false } = {}) {
    this.stop();
    if (!prepared && loaders.length === 1) {
      // Prepara una sola copia mientras el usuario elige el motor.
      const image = Promise.resolve().then(loaders[0]).then(blob => blob ? resize(blob) : null);
      image.catch(() => {});
      loaders = [() => image];
      prepared = true;
    }
    this.loaders = loaders;
    this.prepared = prepared;
    this.$('engines').hidden = true;
    this.$('other-engines').setAttribute('aria-expanded', 'false');
    this.$('results').replaceChildren();
    this.$('progress').textContent = loaders.length > 1 ? loaders.length + ' imágenes seleccionadas' : '';
    for (const button of this.$('engines').children) button.setAttribute('aria-pressed', String(button.dataset.engine === settings.engine));
    if (!this.dialog.open) this.dialog.showModal();
    const preferred = engines.some(engine => engine.id === settings.engine) || settings.engine === 'all' ? settings.engine : 'lens';
    this.start(preferred);
  }
  showEngines() {
    this.$('engines').hidden = false;
    this.$('other-engines').hidden = true;
    this.$('other-engines').setAttribute('aria-expanded', 'true');
  }
  stop() {
    this.controller?.abort();
    this.controller = null;
    this.$('next-search').hidden = true;
    this.$('cancel-search').hidden = true;
    for (const button of this.$('engines').children) button.disabled = false;
    this.$('other-engines').hidden = !this.$('engines').hidden;
  }
  start(id) {
    if (!this.loaders?.length || this.controller) return;
    this.id = id;
    this.index = 0;
    this.controller = new AbortController();
    this.$('other-engines').hidden = true;
    for (const button of this.$('engines').children) {
      button.disabled = true;
      button.setAttribute('aria-pressed', String(button.dataset.engine === id));
    }
    this.$('cancel-search').hidden = this.loaders.length === 1;
    this.run();
  }
  async run() {
    const $ = this.$;
    const signal = this.controller?.signal;
    if (!signal) return;
    $('next-search').hidden = true;
    const chosen = this.id === 'all' ? engines : engines.filter(engine => engine.id === this.id);
    // Reserva las pestañas durante el gesto de usuario, antes de decodificar la imagen.
    const tabs = new Map(chosen.filter(engine => !native && engine.id !== 'trace' && !engine.manualUpload).map(engine => [engine.id, window.open('about:blank', '_blank')]));
    const unused = new Set([...tabs.values()].filter(Boolean));
    $('results').replaceChildren();
    $('progress').textContent = 'Preparando imagen ' + (this.index + 1) + ' de ' + this.loaders.length + (this.id === 'all' ? ' · El navegador puede bloquear algunas pestañas.' : '');
    try {
      const blob = await this.loaders[this.index]();
      if (!blob) throw new Error('La imagen original ya no está disponible.');
      const image = this.prepared ? blob : await resize(blob);
      signal.throwIfAborted();
      $('progress').textContent = (this.id === 'all' ? 'Todos los motores' : chosen[0].name) +
        ' · Imagen ' + (this.index + 1) + ' de ' + this.loaders.length +
        (this.id === 'all' ? ' · El navegador puede bloquear algunas pestañas.' : '');
      let encoded;
      const encodeOnce = () => encoded ??= dataURL(image);
      for (const engine of chosen) {
        signal.throwIfAborted();
        const tab = tabs.get(engine.id);
        try {
          if (engine.id === 'yandex') {
            const result = await this.yandex(engine, image, signal);
            signal.throwIfAborted();
            if (tab) {
              tab.opener = null;
              tab.location.replace(result);
              unused.delete(tab);
            } else if (native && this.id !== 'all') await bridge.open({ url: result });
            const item = this.line('Yandex Images · Imagen enviada. ');
            const link = Object.assign(document.createElement('a'), { href: result, target: '_blank', rel: 'noopener noreferrer', textContent: 'Abrir resultados' });
            if (native) link.onclick = event => { event.preventDefault(); bridge.open({ url: result }).catch(error => this.line(error.message)); };
            item.append(link);
          } else if (engine.manualUpload) this.manualUpload(engine, image);
          else if (engine.id === 'trace') await this.trace(image, signal);
          else if (native && this.id !== 'all' && engine.package && await bridge.send({ data: await encodeOnce(), name: 'framehunt.jpg', target: engine.package, chooser: engine.id === 'lens' }).then(result => result.sent)) {
            this.line(engine.name + ' · Imagen compartida');
            this.fallback(engine, image, 'También puedes abrir el motor en el navegador.');
          } else if ((tab || native) && engine.action) {
            const extra = engine.id === 'sauce' && settings.sauceKey ? { api_key: settings.sauceKey, output_type: '2' } : {};
            const data = engine.base64 || native ? await encodeOnce() : null;
            if (engine.base64) Object.assign(extra, { cbir: 'sbi', imageBin: data.split(',')[1] });
            signal.throwIfAborted();
            if (native) {
              const send = () => bridge.post({ action: engine.action, field: engine.base64 ? '' : engine.field, data: engine.base64 ? '' : data, extra });
              if (this.id === 'all') {
                const item = this.line(engine.name + ' ');
                const submit = Object.assign(document.createElement('button'), { textContent: 'Enviar imagen' });
                submit.onclick = () => send().catch(error => this.line(error.message));
                item.append(submit);
              } else await send();
            } else {
              tab.opener = null;
              post(tab, engine, image, extra);
              unused.delete(tab);
            }
            this.fallback(engine, image, 'Si la subida falla, copia o descarga la imagen.');
          } else {
            const copied = await this.copy(image).catch(() => false);
            signal.throwIfAborted();
            if (tab) {
              tab.opener = null;
              tab.location.replace(engine.url);
              unused.delete(tab);
            } else if (native && this.id !== 'all') await bridge.open({ url: engine.url });
            this.fallback(engine, image, copied ? 'Imagen copiada, pega para buscar.' : 'Copia o descarga la imagen para subirla.');
          }
        } catch (error) {
          if (signal.aborted) return;
          this.fallback(engine, image, error.message);
          if (this.id !== 'all') this.showEngines();
        }
      }
    } catch (error) {
      if (!signal.aborted) this.line(error.message);
    } finally {
      for (const tab of unused) tab.close();
    }
    if (signal.aborted) return;
    this.index++;
    if (this.index < this.loaders.length) $('next-search').hidden = false;
    else this.stop();
  }
  async copy(image) {
    if (native) {
      await bridge.copy({ data: await dataURL(image), name: 'framehunt.jpg' });
      return true;
    }
    if (!navigator.clipboard?.write || !globalThis.ClipboardItem) return false;
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': resize(image, 1600, 'image/png') })]);
    return true;
  }
  async yandex(engine, image, signal) {
    // Envía los bytes directamente. Un Blob sin Content-Type evita la petición previa de CORS.
    const response = await fetch(yandexUpload, {
      method: 'POST',
      body: image.slice(0, image.size),
      signal: AbortSignal.any([signal, AbortSignal.timeout(12000)])
    });
    if (!response.ok) throw new Error('Yandex rechazó la subida. Prueba con la carga manual.');
    const data = await response.json();
    const id = data.cbir_id;
    const original = data.sizes?.orig?.path;
    if (typeof id !== 'string' || !/^\d+\/[\w-]+$/.test(id) ||
        original !== 'https://avatars.mds.yandex.net/get-images-cbir/' + id + '/orig') {
      throw new Error('Yandex no devolvió un resultado de subida. Prueba con la carga manual.');
    }
    const result = new URL(engine.url);
    result.searchParams.set('url', original);
    result.searchParams.set('cbir_id', id);
    result.searchParams.set('cbir_page', 'search-by-image');
    return result.href;
  }
  line(message) {
    const item = Object.assign(document.createElement('div'), { className: 'search-result', textContent: message });
    this.$('results').append(item);
    return item;
  }
  manualUpload(engine, image) {
    const item = this.line(engine.name + ' · Abre el buscador y elige «framehunt.jpg» en su selector de imágenes. ');
    const open = Object.assign(document.createElement('button'), { textContent: native ? 'Guardar y abrir' : 'Descargar y abrir' });
    open.onclick = async () => {
      open.disabled = true;
      try {
        if (native) {
          await save(image, 'framehunt.jpg');
          await bridge.open({ url: engine.url });
        } else {
          saveFile(image, 'framehunt.jpg');
          window.open(engine.url, '_blank', 'noopener,noreferrer');
        }
      } catch (error) { this.line(error.message); }
      finally { open.disabled = false; }
    };
    item.append(open);
    const link = Object.assign(document.createElement('a'), { href: engine.url, target: '_blank', rel: 'noopener noreferrer', textContent: ' Abrir buscador' });
    item.append(link);
  }
  fallback(engine, image, message) {
    const item = this.line(engine.name + ' · ' + message + ' ');
    const copy = Object.assign(document.createElement('button'), { textContent: 'Copiar' });
    copy.onclick = async () => {
      const copied = await this.copy(image).catch(() => false);
      copy.textContent = copied ? 'Copiada' : 'Usa Descargar';
    };
    const download = Object.assign(document.createElement('button'), { textContent: 'Descargar' });
    download.onclick = () => save(image, 'framehunt.jpg').catch(error => this.line(error.message));
    const link = Object.assign(document.createElement('a'), { href: engine.url, target: '_blank', rel: 'noopener noreferrer', textContent: 'Abrir motor' });
    if (native) link.onclick = event => { event.preventDefault(); bridge.open({ url: engine.url }).catch(error => this.line(error.message)); };
    item.append(copy, ' ', download, ' ', link);
  }
  async trace(image, signal) {
    const body = new FormData();
    body.append('image', image, 'framehunt.jpg');
    const response = await fetch('https://api.trace.moe/search?anilistInfo', { method: 'POST', body, signal });
    if (!response.ok) throw new Error('trace.moe respondió con HTTP ' + response.status);
    const { result, error } = await response.json();
    if (error) throw new Error(error);
    if (!result?.length) {
      this.line('trace.moe · Sin coincidencias');
      this.showEngines();
      return;
    }
    for (const hit of result.slice(0, 5)) {
      const title = hit.anilist?.title?.romaji || hit.filename;
      this.line(title + ' · Episodio ' + (hit.episode ?? '—') + ' · ' + time(hit.from) + ' · ' + Math.round(hit.similarity * 100) + '%');
    }
  }
}
