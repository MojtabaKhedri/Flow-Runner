/** Resolve the active WebExtension API namespace (`browser` preferred over `chrome`). */
export function getExtensionApi() {
  const api = globalThis.browser ?? globalThis.chrome;
  if (!api) throw new Error('WebExtension API unavailable');
  return api;
}
