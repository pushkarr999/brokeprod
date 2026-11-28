// /og/<incident-id>.png and /og/site.png: share images generated at build time.
import type { APIRoute, GetStaticPaths } from 'astro';
import { getIncidents, formatDate } from '../../lib/incidents.ts';
import { renderCard, type CardInput } from '../../lib/og.ts';

export const getStaticPaths = (async () => {
  const all = await getIncidents();
  const site: CardInput = {
    title: "Learn from the internet's worst days",
    tagline: `${all.length} real outages, breaches and exploits, replayed step by step and turned into interview practice.`,
    kicker: 'Free · No login needed',
  };
  return [
    { params: { id: 'site' }, props: { card: site } },
    ...all.map((e) => ({
      params: { id: e.id },
      props: {
        card: {
          title: e.data.title,
          tagline: e.data.tagline,
          type: e.data.type,
          severity: e.data.severity,
          date: formatDate(e.data.date, e.data.date_precision),
        } satisfies CardInput,
      },
    })),
  ];
}) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ props }) => {
  const png = await renderCard((props as { card: CardInput }).card);
  return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png' } });
};
