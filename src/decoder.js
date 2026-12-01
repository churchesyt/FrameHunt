import { parseGIF, decompressFrames } from 'gifuct-js';
import UPNG from 'upng-js';
import { canvas, encode, readImage } from './media.js';

export const animationFile = file => /\.(gif|apng|png|webp)$/i.test(file.name) || /^image\/(gif|apng|png|webp)$/.test(file.type);
export async function isAnimated(file) {
  if (!animationFile(file)) return false;
  if (/\.(gif|apng)$/i.test(file.name) || /^image\/(gif|apng)$/.test(file.type)) return true;
  const magic = new TextDecoder();
  const header = new Uint8Array(await file.slice(0, 21).arrayBuffer());
  if (magic.decode(header.slice(8, 12)) === 'WEBP') {
    return magic.decode(header.slice(12, 16)) === 'VP8X' && Boolean(header[20] & 2);
  }
  if (header[0] !== 137 || magic.decode(header.slice(1, 4)) !== 'PNG') return false;
  // acTL aparece antes de IDAT. Salta los bloques auxiliares sin cargar sus datos.
  for (let offset = 8; offset + 12 <= file.size;) {
    const chunk = await file.slice(offset, offset + 8).arrayBuffer();
    const name = magic.decode(new Uint8Array(chunk, 4, 4));
    if (name === 'acTL') return true;
    if (name === 'IDAT' || name === 'IEND') return false;
    offset += new DataView(chunk).getUint32(0) + 12;
  }
  return false;
}
export async function decodeAnimation(file) {
  const ext = file.name.split('.').at(-1).toLowerCase();
  const type = ext === 'apng' || file.type === 'image/apng' ? 'image/png'
    : file.type.startsWith('image/') ? file.type : 'image/' + ext;
  if (!await isAnimated(file)) return null;
  const frames = [];
  if (globalThis.ImageDecoder && await ImageDecoder.isTypeSupported(type)) {
    const decoder = new ImageDecoder({ data: file.stream(), type, preferAnimation: true });
    let retained = false;
    try {
      await decoder.tracks.ready;
      const track = decoder.tracks.selectedTrack;
      if (type === 'image/gif') {
        // Lee los delays comprimidos para indexar el GIF. WebCodecs decodifica solo los cuadros solicitados.
        const gif = parseGIF(await file.arrayBuffer());
        const indexed = gif.frames.filter(frame => frame.image).map((frame, index) => ({
          delay: (frame.gce?.delay || 10) * 10,
          image: async () => (await decoder.decode({ frameIndex: index })).image
        }));
        if (indexed.length) {
          retained = true;
          indexed.close = () => decoder.close();
          return indexed;
        }
      } else if (track.animated) {
        await decoder.completed;
        for (let index = 0; index < track.frameCount; index++) {
          const { image } = await decoder.decode({ frameIndex: index });
          try {
            const surface = canvas(image.displayWidth, image.displayHeight);
            surface.getContext('2d').drawImage(image, 0, 0);
            frames.push({ blob: await encode(surface), delay: image.duration ? image.duration / 1000 : 100 });
          } finally { image.close(); }
        }
        return frames;
      }
    } finally { if (!retained) decoder.close(); }
  }
  if (type === 'image/webp') {
    throw new Error('WebP animado requiere ImageDecoder en este navegador.');
  }
  if (type === 'image/png') {
    const png = UPNG.decode(await file.arrayBuffer());
    if (!png.frames?.length) return null;
    const surface = canvas(png.width, png.height);
    const ctx = surface.getContext('2d');
    for (const [index, data] of UPNG.toRGBA8(png).entries()) {
      ctx.putImageData(new ImageData(new Uint8ClampedArray(data), png.width, png.height), 0, 0);
      frames.push({ blob: await encode(surface), delay: png.frames[index].delay || 100 });
    }
    return frames;
  }
  const gif = parseGIF(await file.arrayBuffer());
  const surface = canvas(gif.lsd.width, gif.lsd.height);
  const ctx = surface.getContext('2d');
  for (const frame of decompressFrames(gif, true)) {
    const { left, top, width, height } = frame.dims;
    const backup = frame.disposalType === 3 ? ctx.getImageData(0, 0, surface.width, surface.height) : null;
    const patch = canvas(width, height);
    patch.getContext('2d').putImageData(new ImageData(frame.patch, width, height), 0, 0);
    ctx.drawImage(patch, left, top);
    frames.push({ blob: await encode(surface), delay: frame.delay || 100 });
    if (frame.disposalType === 2) ctx.clearRect(left, top, width, height);
    if (backup) ctx.putImageData(backup, 0, 0);
  }
  return frames;
}

export async function drawAnimationFrame(frame, draw) {
  if (frame.blob) {
    const image = await readImage(frame.blob);
    return draw(image, image.naturalWidth, image.naturalHeight);
  }
  const image = await frame.image();
  try { return draw(image, image.displayWidth, image.displayHeight); }
  finally { image.close(); }
}

export function animationBlob(frame) {
  return frame.blob ?? drawAnimationFrame(frame, (image, width, height) => {
    const surface = canvas(width, height);
    surface.getContext('2d').drawImage(image, 0, 0);
    return encode(surface);
  });
}
