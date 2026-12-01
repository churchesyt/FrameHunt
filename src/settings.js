const defaults = { theme: 'dark', engine: 'lens', format: 'image/png', quality: 0.92, videoLimit: 128, imageLimit: 256, sauceKey: '', recent: [] };
let saved = {};
try { saved = JSON.parse(localStorage.getItem('framehunt-settings')) || {}; } catch {}
export const settings = { ...defaults, ...saved };
export function update(values) {
  Object.assign(settings, values);
  localStorage.setItem('framehunt-settings', JSON.stringify(settings));
  document.documentElement.dataset.theme = settings.theme;
}
