// Share images (Open Graph cards, spec section 11): 1200x630 PNGs rendered at build time with
// satori (layout -> SVG) and resvg (SVG -> PNG). Styled like the site's RPG windows.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import { SEVERITY_LABELS } from './quips.ts';
import type { IncidentType } from './taxonomy.ts';

// Resolved from the project root: the build bundles this module elsewhere, so a file-relative path breaks.
const font = (file: string) => readFileSync(join(process.cwd(), 'src/assets/fonts', file));
let fonts: { name: string; data: Buffer; weight: 400 | 600 | 700; style: 'normal' }[] | null = null;
const loadFonts = () =>
  (fonts ??= [
    { name: 'Chakra Petch', data: font('ChakraPetch-Bold.ttf'), weight: 700, style: 'normal' },
    { name: 'Chakra Petch', data: font('ChakraPetch-SemiBold.ttf'), weight: 600, style: 'normal' },
    { name: 'Atkinson', data: font('AtkinsonHyperlegible-Regular.ttf'), weight: 400, style: 'normal' },
  ]);

const C = {
  bg: '#10123a', winTop: '#2d36a8', winBottom: '#151a63', edge: '#070926', frame: '#f2f4ff',
  ink: '#f2f4ff', soft: '#b9bff0', gold: '#ffd75e',
};
export const TYPE_COLOR: Record<IncidentType, string> = { outage: '#5cc8ff', vulnerability: '#ffb03a', attack: '#ff6262', supply_chain: '#5fe39a' };
const TYPE_LABEL: Record<IncidentType, string> = { outage: 'OUTAGE', vulnerability: 'EXPLOIT', attack: 'BREACH', supply_chain: 'SUPPLY CHAIN' };

// Tiny element helper so the layout reads like markup.
type El = { type: string; props: Record<string, unknown> };
const h = (type: string, style: Record<string, unknown>, ...children: (El | string | null | false)[]): El => ({
  type,
  props: { style: { display: 'flex', ...style }, children: children.filter((c) => c !== null && c !== false) },
});

// The site's logo: an 8x8 pixel tile with a gold crack through it.
const CRACK = [[4, 0], [4, 1], [3, 2], [3, 3], [4, 3], [5, 4], [4, 5], [3, 6], [3, 7]];
function logo(px: number): El {
  return h(
    'div',
    { position: 'relative', width: px * 8, height: px * 8, background: C.winTop },
    h('div', { position: 'absolute', left: 0, top: 0, width: px * 8, height: px, background: 'rgba(92,200,255,0.35)' }),
    ...CRACK.map(([x, y]) => h('div', { position: 'absolute', left: x * px, top: y * px, width: px, height: px, background: C.gold })),
  );
}

// A few fixed "stars" like the site background.
const STARS = [[60, 40], [210, 590], [400, 22], [700, 604], [930, 30], [1140, 120], [1170, 520], [30, 330], [560, 610], [1010, 590]];

export interface CardInput {
  title: string;
  tagline: string;
  type?: IncidentType;
  severity?: number;
  date?: string;
  kicker?: string;
}

function card(c: CardInput): El {
  const color = c.type ? TYPE_COLOR[c.type] : C.gold;
  const titleSize = c.title.length <= 34 ? 72 : c.title.length <= 52 ? 60 : 50;
  return h(
    'div',
    { width: 1200, height: 630, background: C.bg, position: 'relative', alignItems: 'center', justifyContent: 'center', fontFamily: 'Atkinson' },
    ...STARS.map(([x, y]) => h('div', { position: 'absolute', left: x, top: y, width: 4, height: 4, background: 'rgba(242,244,255,0.55)' })),
    // the window
    h(
      'div',
      {
        width: 1104, height: 534, boxSizing: 'border-box', flexDirection: 'column', justifyContent: 'space-between',
        background: `linear-gradient(180deg, ${C.winTop}, ${C.winBottom})`,
        border: `6px solid ${C.frame}`, borderRadius: 14, boxShadow: `0 0 0 6px ${C.edge}, 14px 14px 0 6px rgba(4,5,24,0.6)`,
        padding: '0 46px 34px', position: 'relative',
      },
      h('div', { position: 'absolute', left: 0, right: 0, top: 0, height: 14, background: color, borderTopLeftRadius: 8, borderTopRightRadius: 8 }),
      // top row: logo + type
      h(
        'div',
        { justifyContent: 'space-between', alignItems: 'center', marginTop: 40 },
        h('div', { alignItems: 'center', gap: 16 }, logo(6), h('div', { fontFamily: 'Chakra Petch', fontWeight: 700, fontSize: 36, color: C.ink }, 'Broke Prod')),
        c.type
          ? h('div', { fontFamily: 'Chakra Petch', fontWeight: 700, fontSize: 26, color, border: `3px solid ${color}`, padding: '6px 16px', letterSpacing: 2 }, TYPE_LABEL[c.type])
          : c.kicker ? h('div', { fontFamily: 'Chakra Petch', fontWeight: 600, fontSize: 26, color: C.gold }, c.kicker) : null,
      ),
      // title + tagline
      h(
        'div',
        { flexDirection: 'column', gap: 18 },
        h('div', { fontFamily: 'Chakra Petch', fontWeight: 700, fontSize: titleSize, lineHeight: 1.08, color: C.ink, textShadow: `4px 4px 0 ${C.edge}` }, c.title),
        h('div', { fontSize: 32, lineHeight: 1.3, color: C.soft }, c.tagline),
      ),
      // bottom row: severity + date / domain
      h(
        'div',
        { justifyContent: 'space-between', alignItems: 'center', fontFamily: 'Chakra Petch', fontWeight: 600, fontSize: 26, color: C.soft },
        c.severity
          ? h(
              'div',
              { alignItems: 'center', gap: 8 },
              ...[1, 2, 3, 4, 5].map((i) => h('div', { width: 26, height: 26, background: i <= c.severity! ? color : 'rgba(255,255,255,0.16)', border: `3px solid ${C.edge}` })),
              h('div', { marginLeft: 12, color: C.ink }, SEVERITY_LABELS[c.severity] ?? ''),
            )
          : h('div', { color: C.gold }, '▶ Learn from real tech failures'),
        h('div', {}, c.date ? `${c.date}  ·  brokeprod.pages.dev` : 'brokeprod.pages.dev'),
      ),
    ),
  );
}

export async function renderCard(c: CardInput): Promise<Buffer> {
  const svg = await satori(card(c) as unknown as Parameters<typeof satori>[0], { width: 1200, height: 630, fonts: loadFonts() });
  return new Resvg(svg, { fitTo: { mode: 'width', value: 1200 } }).render().asPng();
}
