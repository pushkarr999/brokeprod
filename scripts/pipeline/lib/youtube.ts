// YouTube Data API v3 search (spec section 8): find explainer videos and keep only those
// whose title clearly matches the incident. Needs YOUTUBE_API_KEY; skipped without it.
import { checkUrl, decodeEntities, todayISO } from './http.ts';
import { tokens } from './existing.ts';
import type { Link } from './assemble.ts';

const API = 'https://www.googleapis.com/youtube/v3/search';

/** A title "clearly matches" when it contains at least 2 of the incident's key words and its main proper noun. */
export function titleMatches(incidentName: string, videoTitle: string, keyTerm: string): boolean {
  const want = tokens(incidentName);
  const have = tokens(decodeEntities(videoTitle));
  let shared = 0;
  for (const t of want) if (have.has(t)) shared++;
  return shared >= 2 && have.has(keyTerm.toLowerCase());
}

export async function findVideos(incidentName: string, keyTerm: string, max = 2): Promise<Link[]> {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) return [];
  const url = `${API}?part=snippet&type=video&maxResults=10&relevanceLanguage=en&safeSearch=strict&q=${encodeURIComponent(incidentName)}&key=${key}`;
  let data: { items?: Array<{ id: { videoId: string }; snippet: { title: string; channelTitle: string } }> };
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) return [];
    data = await res.json();
  } catch {
    return [];
  }
  const out: Link[] = [];
  for (const it of data.items ?? []) {
    if (out.length >= max) break;
    const title = decodeEntities(it.snippet.title);
    if (!titleMatches(incidentName, title, keyTerm)) continue;
    const watch = `https://www.youtube.com/watch?v=${it.id.videoId}`;
    if ((await checkUrl(watch)) !== 200) continue;
    out.push({ title, url: watch, type: 'video', source: `YouTube (${decodeEntities(it.snippet.channelTitle)})`, checked: todayISO() });
  }
  return out;
}
