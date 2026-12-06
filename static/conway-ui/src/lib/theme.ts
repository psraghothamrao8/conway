export type ThemeName = 'light' | 'dark';

export interface Palette {
  canvas: string;
  dot: string;
  panel: string;
  hairline: string;
  ink: string;
  ink2: string;
  ink3: string;
  cobalt: string;
  coral: string;
  emerald: string;
  ochre: string;
  violet: string;
  intraEdge: string;
  connector: string;
  halo: string;
  shadow: string;
  membraneFill: number;
}

export const PALETTES: Record<ThemeName, Palette> = {
  light: {
    canvas: '#F7F8FA',
    dot: '#DCE1EA',
    panel: '#FFFFFF',
    hairline: '#DFE3EB',
    ink: '#172B4D',
    ink2: '#5E6C84',
    ink3: '#8993A4',
    cobalt: '#0C66E4',
    coral: '#DE350B',
    emerald: '#0B875B',
    ochre: '#D97706',
    violet: '#6E56CF',
    intraEdge: '#8993A4',
    connector: '#B3BAC5',
    halo: 'rgba(247,248,250,0.92)',
    shadow: 'rgba(9,30,66,0.16)',
    membraneFill: 0.07,
  },
  dark: {
    canvas: '#0D1117',
    dot: '#212836',
    panel: '#161B22',
    hairline: '#2B3442',
    ink: '#E6EDF3',
    ink2: '#8B949E',
    ink3: '#6E7681',
    cobalt: '#579DFF',
    coral: '#FF6B6B',
    emerald: '#34D399',
    ochre: '#FBBF24',
    violet: '#A78BFA',
    intraEdge: '#6E7681',
    connector: '#3B4452',
    halo: 'rgba(13,17,23,0.9)',
    shadow: 'rgba(0,0,0,0.5)',
    membraneFill: 0.11,
  },
};

/** Team membrane hues; dark mode lifts them slightly for contrast. */
export const TEAM_HUES = ['#2563EB', '#0D9488', '#4F46E5', '#B45309', '#BE123C', '#475569'];
const DARK_LIFT: Record<string, string> = {
  '#2563EB': '#60A5FA',
  '#0D9488': '#2DD4BF',
  '#4F46E5': '#818CF8',
  '#B45309': '#F59E0B',
  '#BE123C': '#FB7185',
  '#475569': '#94A3B8',
};
export function teamColor(hex: string, theme: ThemeName): string {
  return theme === 'dark' ? DARK_LIFT[hex.toUpperCase()] ?? hex : hex;
}

/** Natural-team (Louvain) membranes: violet family only. */
export const NATURAL_HUES_LIGHT = ['#6E56CF', '#7C3AED', '#8B5CF6', '#6D28D9', '#9333EA', '#5B21B6', '#7E22CE', '#A855F7'];
export const NATURAL_HUES_DARK = ['#A78BFA', '#C4B5FD', '#B794F4', '#9F7AEA', '#D6BCFA', '#A78BFA', '#C084FC', '#E9D5FF'];

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function rgba(hex: string, a: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${a})`;
}
export function mix(a: string, b: string, t: number): string {
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  const r = Math.round(r1 + (r2 - r1) * t);
  const g = Math.round(g1 + (g2 - g1) * t);
  const bb = Math.round(b1 + (b2 - b1) * t);
  return `#${((1 << 24) | (r << 16) | (g << 8) | bb).toString(16).slice(1)}`;
}
