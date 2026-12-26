// The name of a shortcut as the person's keyboard writes it: ⌘ K on a Mac, Ctrl K everywhere else. Only the name: the code that reads
// the keys accepts both.
export const isMac = (platform = globalThis.navigator?.platform) => /^Mac/.test(platform ?? '');
export const shortcut = (key, platform) => `${isMac(platform) ? '⌘' : 'Ctrl'} ${key}`;
