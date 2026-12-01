import { canvas, encode, readImage } from './media.js';
import { gestures } from './gestures.js';

export class Viewer {
  constructor($) {
    this.$ = $;
    this.surface = $('image-canvas');
    this.stage = $('image-stage');
    this.resetZoom = gestures(this.stage, () => this.surface, { disabled: () => this.cropping });
    const point = event => {
      const bounds = this.surface.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(this.surface.width, (event.clientX - bounds.left) * this.surface.width / bounds.width)),
        y: Math.max(0, Math.min(this.surface.height, (event.clientY - bounds.top) * this.surface.height / bounds.height))
      };
    };
    this.stage.addEventListener('pointerdown', event => {
      if (!this.cropping || event.button !== 0) return;
      this.start = point(event);
      this.stage.setPointerCapture(event.pointerId);
      this.pointer = event.pointerId;
      this.select(this.start);
    });
    this.stage.addEventListener('pointermove', event => {
      if (this.pointer === event.pointerId) this.select(point(event));
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      this.stage.addEventListener(type, event => {
        if (this.pointer === event.pointerId) this.pointer = null;
      });
    }
    $('ratio').onchange = () => { if (this.end) this.select(this.end); };
    $('crop').onclick = () => this.cropMode(true);
    $('cancel-crop').onclick = () => this.cropMode(false);
    $('rotate').onclick = () => this.transform(true);
    $('flip').onclick = () => this.transform(false);
  }
  async open(mode, entry, blob) {
    const image = await readImage(blob);
    Object.assign(this, { mode, entry, blob, modified: false });
    this.$('viewer-title').textContent = entry.name;
    this.$('image-tag').value = entry.label || '';
    this.$('tag-control').hidden = mode !== 'images';
    this.$('image-transfer').textContent = mode === 'images' ? 'Enviar a Video/GIF' : 'Enviar a galería';
    this.surface.width = image.naturalWidth;
    this.surface.height = image.naturalHeight;
    this.surface.getContext('2d').drawImage(image, 0, 0);
    this.cropMode(false);
    this.resetZoom();
    this.$('viewer').showModal();
  }
  cropMode(active) {
    this.cropping = active;
    this.selection = this.end = this.start = this.pointer = null;
    this.$('crop-controls').hidden = !active;
    this.$('crop-box').hidden = true;
    if (active) this.resetZoom();
  }
  select(end) {
    this.end = end;
    const start = this.start;
    let width = Math.abs(end.x - start.x);
    let height = Math.abs(end.y - start.y);
    const ratio = Number(this.$('ratio').value);
    if (ratio) {
      width = Math.min(width, height * ratio);
      height = width / ratio;
    }
    const x = end.x < start.x ? start.x - width : start.x;
    const y = end.y < start.y ? start.y - height : start.y;
    this.selection = { x, y, width, height };
    const bounds = this.surface.getBoundingClientRect();
    const stage = this.stage.getBoundingClientRect();
    const box = this.$('crop-box');
    const scale = bounds.width / this.surface.width;
    Object.assign(box.style, {
      left: bounds.left - stage.left + x * scale + 'px',
      top: bounds.top - stage.top + y * scale + 'px',
      width: width * scale + 'px', height: height * scale + 'px'
    });
    box.hidden = false;
  }
  transform(rotate) {
    this.cropMode(false);
    const { width, height } = this.surface;
    const output = canvas(rotate ? height : width, rotate ? width : height);
    const context = output.getContext('2d');
    if (rotate) { context.translate(height, 0); context.rotate(Math.PI / 2); }
    else { context.translate(width, 0); context.scale(-1, 1); }
    context.drawImage(this.surface, 0, 0);
    this.surface.width = output.width;
    this.surface.height = output.height;
    this.surface.getContext('2d').drawImage(output, 0, 0);
    this.modified = true;
    this.resetZoom();
  }
  current() { return this.modified ? encode(this.surface) : Promise.resolve(this.blob); }
  cropBlob() {
    const region = this.selection;
    if (!region || region.width < 2 || region.height < 2) throw new Error('Dibuja un rectángulo sobre la imagen primero.');
    const output = canvas(Math.round(region.width), Math.round(region.height));
    output.getContext('2d').drawImage(this.surface, region.x, region.y, region.width, region.height, 0, 0, output.width, output.height);
    return encode(output);
  }
}
