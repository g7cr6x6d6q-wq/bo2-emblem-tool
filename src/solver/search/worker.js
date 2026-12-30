import { loadMaskLibrary, solveImage } from './engine.js';

let cancelled = false;
self.onmessage = async ({ data }) => {
  if (data.type === 'cancel') { cancelled = true; return; }
  try {
    if (data.type === 'init') {
      loadMaskLibrary(data);
      self.postMessage({ type: 'ready' });
    } else if (data.type === 'solve') {
      cancelled = false;
      const result = await solveImage(data.job,
        (progress) => self.postMessage({ type: 'progress', progress }),
        () => cancelled);
      self.postMessage({ type: 'done', result });
    }
  } catch (error) {
    self.postMessage({ type: 'error', message: String(error?.message || error) });
  }
};
