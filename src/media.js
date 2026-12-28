export function canvas(width, height) {
  return Object.assign(document.createElement('canvas'), { width, height });
}
export function encode(surface, type = 'image/png', quality) {
  return new Promise((resolve, reject) => surface.toBlob(blob => blob ? resolve(blob) : reject(new Error('No se pudo crear la imagen.')), type, quality));
}
export async function readImage(blob) {
  const url = URL.createObjectURL(blob);
  const image = new Image();
  try {
    image.src = url;
    await image.decode();
    return image;
  } finally { URL.revokeObjectURL(url); }
}
export async function resize(blob, max = 1600, type = 'image/jpeg', { software = false } = {}) {
  const image = await readImage(blob);
  const scale = Math.min(1, max / Math.max(image.naturalWidth, image.naturalHeight));
  const output = canvas(Math.max(1, Math.round(image.naturalWidth * scale)), Math.max(1, Math.round(image.naturalHeight * scale)));
  try {
    const ctx = output.getContext('2d', { willReadFrequently: software });
    if (type === 'image/jpeg') {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, output.width, output.height);
    }
    ctx.drawImage(image, 0, 0, output.width, output.height);
    image.removeAttribute('src');
    return await encode(output, type, 0.88);
  } finally {
    image.removeAttribute('src');
    output.width = output.height = 0;
  }
}
export function saveFile(blob, name) {
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export const time = value => Number.isFinite(value) ? new Date(value * 1000).toISOString().slice(11, 23) : '—';
