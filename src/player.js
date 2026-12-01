import { BlobSource, EncodedPacketSink, Input, MATROSKA, MP4, QTFF, WEBM, VideoSampleSink } from 'mediabunny';
import { canvas, encode } from './media.js';
import { animationBlob, drawAnimationFrame } from './decoder.js';
import { Zip, ZipPassThrough } from 'fflate';
import UPNG from 'upng-js';

function metadata(video, url) {
  return new Promise((resolve, reject) => {
    const finish = error => {
      video.removeEventListener('loadeddata', ready);
      video.removeEventListener('error', failed);
      clearTimeout(timeout);
      error ? reject(error) : resolve();
    };
    const ready = () => finish();
    const failed = () => finish(new Error('El WebView no reproduce este códec o contenedor.'));
    const timeout = setTimeout(failed, 12000);
    video.addEventListener('loadeddata', ready);
    video.addEventListener('error', failed);
    video.src = url;
    video.load();
  });
}
function frameAt(timeline, position) {
  let left = 0;
  let right = timeline.length;
  while (left < right) {
    const middle = (left + right) >>> 1;
    if (timeline[middle] <= position + 0.000001) left = middle + 1;
    else right = middle;
  }
  return Math.max(0, left - 1);
}
export class Player {
  constructor(video, surface, onChange, onProblem) {
    Object.assign(this, { video, surface, onChange, onProblem, speed: 1, revision: 0 });
    video.addEventListener('timeupdate', () => {
      if (this.kind !== 'video') return;
      if (!video.requestVideoFrameCallback) this.checkLoop();
      if (!video.requestVideoFrameCallback) this.presented = video.currentTime;
      onChange();
    });
    video.addEventListener('ended', () => {
      if (this.kind === 'video' && this.b > this.a && video.currentTime >= this.b) {
        this.seek(this.a).then(() => video.play()).catch(() => this.markProblem());
      }
      onChange();
    });
    video.addEventListener('error', () => {
      if (this.kind === 'video' && !this.recovering) this.markProblem();
    });
    for (const event of ['waiting', 'stalled', 'seeking']) video.addEventListener(event, () => {
      if (this.kind !== 'video' || this.recovering || this.stallTimer || (video.paused && !video.seeking)) return;
      this.stallTimer = setTimeout(() => {
        this.stallTimer = null;
        if (video.seeking || (!video.paused && video.readyState < 3)) this.markProblem();
      }, 5000);
    });
    video.addEventListener('playing', () => {
      this.clearStall();
      if (this.kind === 'video') this.surface.hidden = true;
    });
    video.addEventListener('seeked', () => {
      this.clearStall();
      this.showPausedFrame();
    });
    video.addEventListener('durationchange', () => {
      if (this.kind !== 'video' || !Number.isFinite(video.duration)) return;
      this.duration = video.duration;
      onChange();
    });
    video.addEventListener('play', onChange);
    video.addEventListener('pause', () => {
      this.showPausedFrame();
      onChange();
    });
    if (video.requestVideoFrameCallback) {
      const presented = (_, data) => {
        if (this.kind === 'video') {
          this.presented = data.mediaTime;
          if (!video.seeking && this.frame === this.requestedFrame) this.requestedFrame = undefined;
          this.checkLoop();
          onChange();
        }
        video.requestVideoFrameCallback(presented);
      };
      video.requestVideoFrameCallback(presented);
    }
  }
  showPausedFrame() {
    const { video, surface } = this;
    if (this.kind !== 'video' || !video.paused || video.seeking || video.readyState < 2 ||
        !video.videoWidth || !video.videoHeight) return false;
    if (surface.width !== video.videoWidth) surface.width = video.videoWidth;
    if (surface.height !== video.videoHeight) surface.height = video.videoHeight;
    surface.getContext('2d').drawImage(video, 0, 0);
    surface.hidden = false;
    return true;
  }
  checkLoop() {
    const { video, a, b } = this;
    if (!video.paused && !video.seeking && b > a && video.currentTime >= b) video.currentTime = a;
  }
  clearStall() {
    clearTimeout(this.stallTimer);
    this.stallTimer = null;
  }
  markProblem() {
    if (this.problem) return;
    this.problem = true;
    this.clearStall();
    this.pause();
    this.onProblem?.('El video se detuvo. Pulsa «Recuperar video» para volver al último cuadro.');
  }
  async recover() {
    if (this.kind !== 'video' || this.recovering) return;
    const revision = this.revision;
    const position = this.presented;
    this.pause();
    this.recovering = true;
    this.onChange();
    try {
      if (this.webm && this.track && await this.useSamples(this.track, position, revision)) {
        this.problem = false;
        this.onProblem?.('WebM abierto en modo cuadro a cuadro. En este modo el audio está desactivado.');
        return;
      }
      if (revision !== this.revision) return;
      await metadata(this.video, this.url);
      if (revision !== this.revision) return;
      await this.seek(position);
      await this.waitForSeek();
      if (revision === this.revision) {
        this.showPausedFrame();
        this.problem = false;
      }
    } finally {
      if (revision === this.revision) {
        this.recovering = false;
        this.onChange();
      }
    }
  }
  get position() { return this.kind === 'video' ? this.video.currentTime : this.timeline?.[this.index] || 0; }
  get frame() { return this.timeline?.length ? (this.kind === 'video' ? frameAt(this.timeline, this.presented) : this.index) : -1; }
  get playing() { return this.kind === 'video' ? !this.video.paused : Boolean(this.timer); }
  reset() {
    this.revision++;
    this.paint = (this.paint || 0) + 1;
    this.clearStall();
    this.pause();
    this.video.removeAttribute('src');
    this.video.load();
    if (this.url) URL.revokeObjectURL(this.url);
    this.input?.dispose();
    this.frames?.close?.();
    this.release?.();
    this.release = null;
    this.rendering = null;
    Object.assign(this, { url: null, frames: null, input: null, track: null, sink: null, timeline: [], kind: null, duration: 0, index: 0, presented: 0, a: null, b: null, problem: false, recovering: false });
    this.video.hidden = true;
    this.surface.hidden = true;
    this.requestedFrame = undefined;
    this.onChange();
  }
  async open(file, frames, release) {
    this.reset();
    this.release = release;
    const revision = this.revision;
    this.name = file.name;
    this.webm = file.type === 'video/webm' || /\.webm$/i.test(file.name);
    if (frames?.length) {
      this.kind = 'animation';
      this.frames = frames;
      this.timeline = frames.map(frame => {
        const start = this.duration;
        this.duration += frame.delay / 1000;
        return start;
      });
      await this.seek(0);
      return;
    }
    this.url = URL.createObjectURL(file);
    try {
      await metadata(this.video, this.url);
      if (revision !== this.revision) return;
      this.kind = 'video';
      this.video.hidden = false;
      this.duration = this.video.duration;
      this.showPausedFrame();
      this.onChange();
    } catch (error) {
      if (revision !== this.revision) return;
      if (!this.webm && !/\.mkv$/i.test(file.name)) throw error;
    }
    const input = new Input({ source: new BlobSource(file), formats: [MP4, QTFF, WEBM, MATROSKA] });
    this.input = input;
    try {
      const track = await input.getPrimaryVideoTrack();
      if (revision !== this.revision) return;
      const timestamps = new Set();
      const packets = new EncodedPacketSink(track);
      // Lee metadatos de paquetes en disco sin retener los fotogramas del video.
      let inspected = 0;
      for await (const packet of packets.packets(undefined, undefined, { metadataOnly: true })) {
        if (revision !== this.revision) return;
        timestamps.add(packet.timestamp);
        if (++inspected % 2048 === 0) await new Promise(resolve => setTimeout(resolve, 0));
      }
      const sorted = [...timestamps].sort((a, b) => a - b);
      const origin = this.kind === 'video' ? Math.min(0, sorted[0]) : sorted[0];
      this.timeline = sorted.map(value => value - origin);
      this.track = track;
      this.origin = origin;
      if (this.kind === 'video' && !Number.isFinite(this.duration)) {
        const duration = await input.computeDuration();
        if (revision !== this.revision) return;
        this.duration = duration - origin;
      }
      if (!this.kind && await this.useSamples(track, 0, revision)) {
        this.onProblem?.('Video abierto en modo cuadro a cuadro. En este modo el audio está desactivado.');
      }
    } catch (error) {
      if (revision !== this.revision) return;
      if (!this.kind) throw error;
    }
    if (!this.kind) throw new Error('El dispositivo no puede decodificar este video. Puedes convertirlo a MP4 H.264.');
    this.onChange();
  }
  async useSamples(track, position, revision) {
    if (!this.timeline.length) return false;
    const input = this.input;
    const previous = { kind: this.kind, duration: this.duration };
    try {
      if (!await track.canDecode() || revision !== this.revision) return false;
      const duration = await input.computeDuration() - this.origin;
      if (revision !== this.revision) return false;
      this.kind = 'samples';
      this.duration = duration;
      this.sink = new VideoSampleSink(track);
      this.requestedFrame = undefined;
      await this.seek(position);
      if (revision !== this.revision) return false;
      this.video.hidden = true;
      return true;
    } catch (error) {
      if (revision !== this.revision) return false;
      Object.assign(this, previous, { sink: null });
      if (!previous.kind) throw error;
      return false;
    }
  }
  pause() {
    this.video.pause();
    if (!this.video.seeking) this.clearStall();
    clearTimeout(this.timer);
    this.timer = null;
    this.onChange();
  }
  async toggle() {
    if (this.playing) return this.pause();
    if (this.recovering) return;
    if (this.problem) await this.recover();
    if (this.problem) return;
    if (this.kind === 'video') {
      this.video.playbackRate = this.speed;
      this.requestedFrame = undefined;
      try { await this.video.play(); }
      catch (error) { if (error.name !== 'AbortError') throw error; }
    } else if (this.kind) {
      const tick = () => {
        const next = this.index + 1;
        const delay = 1000 * ((this.timeline[next] ?? this.duration) - this.position);
        this.timer = setTimeout(async () => {
          const target = next >= this.timeline.length || (this.b > this.a && this.timeline[next] >= this.b) ? (this.b > this.a ? this.a : 0) : this.timeline[next];
          try { await this.seek(target); }
          catch { this.pause(); return; }
          if (this.timer) tick();
        }, Math.max(1, delay / this.speed));
        this.onChange();
      };
      tick();
    }
  }
  changeSpeed(speed) {
    this.speed = speed;
    if (this.kind === 'video') {
      try { this.video.playbackRate = speed; }
      catch { this.video.playbackRate = 0.25; return false; }
      return this.video.playbackRate === speed;
    }
    return true;
  }
  async seek(position, targetFrame) {
    if (!this.kind || !Number.isFinite(position)) return;
    position = Math.max(0, Number.isFinite(this.duration) ? Math.min(position, this.duration) : position);
    if (this.kind === 'video') {
      this.requestedFrame = targetFrame;
      const next = this.timeline[targetFrame + 1] ?? this.duration;
      // Busca dentro del intervalo del frame para evitar redondeos en el límite.
      this.video.currentTime = targetFrame === undefined ? position : position + Math.max(0, Math.min(0.001, (next - position) / 2));
      return;
    }
    this.index = frameAt(this.timeline, position);
    const paint = this.paint = (this.paint || 0) + 1;
    this.rendering = (this.rendering?.catch(() => {}) ?? Promise.resolve()).then(() => {
      if (this.paint === paint) return this.drawFrame(paint);
    });
    return this.rendering;
  }
  async drawFrame(paint) {
    if (this.kind === 'animation') {
      await drawAnimationFrame(this.frames[this.index], (image, width, height) => {
        if (paint !== this.paint) return;
        if (this.surface.width !== width) this.surface.width = width;
        if (this.surface.height !== height) this.surface.height = height;
        const context = this.surface.getContext('2d');
        context.clearRect(0, 0, width, height);
        context.drawImage(image, 0, 0);
      });
      if (paint !== this.paint) return;
    } else {
      const sample = await this.sink.getSample(this.timeline[this.index] + this.origin + 0.000001);
      if (!sample) throw new Error('No se pudo decodificar el cuadro del video.');
      try {
        if (paint !== this.paint) return;
        if (this.surface.width !== sample.displayWidth) this.surface.width = sample.displayWidth;
        if (this.surface.height !== sample.displayHeight) this.surface.height = sample.displayHeight;
        sample.draw(this.surface.getContext('2d'), 0, 0);
      } finally { sample.close(); }
    }
    this.surface.hidden = false;
    this.onChange();
  }
  step(delta) {
    if (!this.timeline.length) throw new Error('El índice exacto de cuadros no está disponible para este archivo.');
    this.pause();
    const index = Math.max(0, Math.min(this.timeline.length - 1, (this.requestedFrame ?? this.frame) + delta));
    return this.seek(this.timeline[index], index);
  }
  async waitForSeek() {
    if (!this.video.seeking) return;
    const video = this.video;
    return new Promise((resolve, reject) => {
      const finish = error => {
        clearTimeout(timer);
        video.removeEventListener('seeked', ready);
        video.removeEventListener('error', failed);
        video.removeEventListener('emptied', cancelled);
        error ? reject(error) : resolve();
      };
      const ready = () => finish();
      const failed = () => finish(new Error('El cuadro todavía no está disponible.'));
      const cancelled = () => finish(new DOMException('Cambió el video.', 'AbortError'));
      const timer = setTimeout(failed, 5000);
      video.addEventListener('seeked', ready);
      video.addEventListener('error', failed);
      video.addEventListener('emptied', cancelled);
    });
  }
  async capture(format, quality, max = Infinity) {
    if (!this.kind) throw new Error('Abre un video o animación primero.');
    const revision = this.revision;
    if (this.kind === 'video') await this.waitForSeek();
    if (revision !== this.revision) throw new DOMException('Cambió el video.', 'AbortError');
    if (this.kind !== 'video') {
      let rendering;
      do {
        rendering = this.rendering;
        await rendering;
      } while (rendering !== this.rendering && this.kind && this.kind !== 'video');
      if (!this.kind || this.kind === 'video') throw new Error('El archivo cambió durante la captura.');
    }
    const video = this.kind === 'video' && !this.showPausedFrame();
    const source = video ? this.video : this.surface;
    const width = video ? source.videoWidth : source.width;
    const height = video ? source.videoHeight : source.height;
    if (!width || !height || (video && source.readyState < 2)) throw new Error('El cuadro todavía no está disponible.');
    if (!video && max === Infinity) return encode(source, format, quality);
    const scale = Math.min(1, max / Math.max(width, height));
    const output = canvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
    const context = output.getContext('2d');
    if (format === 'image/jpeg') {
      context.fillStyle = '#fff';
      context.fillRect(0, 0, output.width, output.height);
    }
    context.drawImage(source, 0, 0, output.width, output.height);
    return encode(output, format, quality);
  }
  async exportFrames(range) {
    if (!this.frames) throw new Error('Esta exportación está disponible para GIF, APNG y WebP animado.');
    if (range && !(this.b > this.a)) throw new Error('Marca primero los puntos A y B.');
    const chunks = [];
    const zip = new Zip((error, chunk) => {
      if (error) throw error;
      chunks.push(chunk);
    });
    const timings = [];
    for (const [index, frame] of this.frames.entries()) {
      const start = this.timeline[index];
      if (range && (start + frame.delay / 1000 <= this.a || start >= this.b)) continue;
      const name = 'frame-' + String(index + 1).padStart(6, '0') + '.png';
      const entry = new ZipPassThrough(name);
      zip.add(entry);
      entry.push(new Uint8Array(await (await animationBlob(frame)).arrayBuffer()), true);
      timings.push({ name, delayMs: range ? Math.round((Math.min(this.b, start + frame.delay / 1000) - Math.max(this.a, start)) * 1000) : frame.delay });
    }
    const entry = new ZipPassThrough('tiempos.json');
    zip.add(entry);
    entry.push(new TextEncoder().encode(JSON.stringify(timings, null, 2)), true);
    zip.end();
    return new Blob(chunks, { type: 'application/zip' });
  }
  async exportAnimation() {
    if (!this.frames) throw new Error('Abre una animación primero.');
    if (!(this.b > this.a)) throw new Error('Marca primero los puntos A y B.');
    const width = this.surface.width;
    const height = this.surface.height;
    const surface = canvas(width, height);
    const context = surface.getContext('2d', { willReadFrequently: true });
    const images = [], delays = [];
    for (const [index, frame] of this.frames.entries()) {
      const start = this.timeline[index];
      const duration = Math.min(this.b, start + frame.delay / 1000) - Math.max(this.a, start);
      if (duration <= 0) continue;
      context.clearRect(0, 0, width, height);
      await drawAnimationFrame(frame, image => context.drawImage(image, 0, 0));
      images.push(context.getImageData(0, 0, width, height).data.buffer);
      delays.push(Math.max(1, Math.round(duration * 1000)));
    }
    if (!images.length) throw new Error('El tramo no contiene cuadros.');
    return new Blob([UPNG.encode(images, width, height, 0, delays)], { type: 'image/png' });
  }
}
