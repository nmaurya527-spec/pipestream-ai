/**
 * Local anti-clickbait title normalizer used alongside the DeArrow API.
 * Converts shouting ALL-CAPS phrases and excessive punctuation into clean, readable titles.
 */

const PRESERVED_ACRONYMS_MAP = new Map<string, string>([
  ['AI', 'AI'], ['API', 'API'], ['CPU', 'CPU'], ['GPU', 'GPU'], ['RAM', 'RAM'],
  ['SSD', 'SSD'], ['OLED', 'OLED'], ['LCD', 'LCD'], ['HDR', 'HDR'], ['FPS', 'FPS'],
  ['USB', 'USB'], ['HDMI', 'HDMI'], ['PWA', 'PWA'], ['HTML', 'HTML'], ['CSS', 'CSS'],
  ['JS', 'JS'], ['TS', 'TS'], ['UI', 'UI'], ['UX', 'UX'], ['TV', 'TV'],
  ['NASA', 'NASA'], ['ESA', 'ESA'], ['ISS', 'ISS'], ['JWST', 'JWST'],
  ['M1', 'M1'], ['M2', 'M2'], ['M3', 'M3'], ['M4', 'M4'],
  ['IOS', 'iOS'], ['IPADOS', 'iPadOS'], ['MACOS', 'macOS'], ['LINUX', 'Linux'],
  ['DIY', 'DIY'], ['4K', '4K'], ['8K', '8K'], ['60FPS', '60FPS'], ['120HZ', '120Hz'],
  ['EV', 'EV'], ['LED', 'LED'], ['RAW', 'RAW'],
  ['GTA', 'GTA'], ['BBC', 'BBC'], ['DW', 'DW'], ['PC', 'PC'],
  ['PS5', 'PS5'], ['RPG', 'RPG'], ['BGMI', 'BGMI'], ['BMW', 'BMW'], ['SUV', 'SUV'],
]);

const MINOR_WORDS = new Set([
  'a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'in', 'nor',
  'of', 'on', 'or', 'so', 'the', 'to', 'up', 'yet', 'vs', 'with',
]);

export function cleanClickbaitTitle(title: string, deArrowOfficialTitle?: string): string {
  if (deArrowOfficialTitle && deArrowOfficialTitle.trim().length > 2) {
    return deArrowOfficialTitle.trim().replace(/^>\s*/, '');
  }

  let result = title.trim();
  if (!result) return '';

  // Remove repeated exclamation/question marks
  result = result.replace(/[!?]{2,}/g, '');
  result = result.replace(/\s+\|\s+.*$/, (match) => {
    const suffix = match.slice(3).trim();
    if (/^(must watch|insane|gone wrong|shocking|not clickbait)$/i.test(suffix)) {
      return '';
    }
    return match;
  });

  // Remove parenthetical clickbait hype
  result = result.replace(/\s*[\(\[]\s*(?:must watch|not clickbait|gone wrong|insane|you won't believe|shocking|exposed)\s*[\)\]]/gi, '');

  const words = result.split(/\s+/);
  const uppercaseWordCount = words.filter((w) => {
    const bare = w.replace(/[^A-Za-z0-9]/g, '');
    return bare.length >= 3 && bare === bare.toUpperCase() && !PRESERVED_ACRONYMS_MAP.has(bare.toUpperCase());
  }).length;

  const isMostlyCaps = words.length >= 3 && uppercaseWordCount / words.length >= 0.4;

  const normalized = words.map((word, idx) => {
    const match = word.match(/^([^A-Za-z0-9]*)([A-Za-z0-9'-]+)([^A-Za-z0-9]*)$/);
    if (!match) return word;
    const [, prefix, core, suffix] = match;
    const upperCore = core.toUpperCase();
    const preserved = PRESERVED_ACRONYMS_MAP.get(upperCore);
    if (preserved) {
      return `${prefix}${preserved}${suffix}`;
    }

    const isShoutWord = core.length >= 4 && core === upperCore;
    if (isMostlyCaps || isShoutWord) {
      const lower = core.toLowerCase();
      if (idx === 0) {
        return `${prefix}${lower.charAt(0).toUpperCase()}${lower.slice(1)}${suffix}`;
      }
      if (MINOR_WORDS.has(lower)) {
        return `${prefix}${lower}${suffix}`;
      }
      return `${prefix}${lower.charAt(0).toUpperCase()}${lower.slice(1)}${suffix}`;
    }

    return word;
  });

  return normalized.join(' ').replace(/\s{2,}/g, ' ').trim();
}
