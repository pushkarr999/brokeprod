// Claude API calls for the pipeline (spec section 10): triage, web search for sources/links,
// and generating incident content as structured output.
//
// Model: claude-sonnet-5-5 by default (override with PIPELINE_MODEL, e.g. claude-opus-5-5). Server-side fallbacks are
// enabled so a safety-classifier refusal on a security write-up is retried automatically.
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { GeneratedIncident, TriageResult } from './gen-schema.ts';

export const MODEL = process.env.PIPELINE_MODEL || 'claude-sonnet-5-5';
const BETAS = ['server-side-fallback-2026-07-01'];

// Approximate USD per million tokens for the budget guard. Check the pricing page and
// update if you change PIPELINE_MODEL. Web search is billed per search on top of tokens.
// Defaults are Claude Sonnet 5.5 rates ($2 in / $10 out, cache reads $0.10, 5-minute cache writes 1.25x).
const PRICE = { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 };
const SEARCH_USD = Number(process.env.PIPELINE_SEARCH_USD || 0.01);

export interface SearchResult { url: string; title: string; pageAge: string | null }
export interface SourceDoc { id: string; url: string; title: string; publisher: string; text: string; official: boolean }

/** Narrow interface so tests can swap in a fake without touching the network. */
export interface ClaudeApi {
  triage(prompt: string): Promise<TriageResult>;
  search(query: string): Promise<SearchResult[]>;
  generate(system: string, user: string, repairNote?: string): Promise<{ data: GeneratedIncident | null; stop: string }>;
  spentUsd(): number;
}

export class BudgetExceeded extends Error {}

export function createClaude(maxUsd: number): ClaudeApi {
  const client = new Anthropic();
  let spent = 0;

  function account(usage: Anthropic.Beta.BetaUsage | undefined, searches = 0) {
    if (usage) {
      spent +=
        ((usage.input_tokens ?? 0) * PRICE.input +
          (usage.output_tokens ?? 0) * PRICE.output +
          (usage.cache_creation_input_tokens ?? 0) * PRICE.cacheWrite +
          (usage.cache_read_input_tokens ?? 0) * PRICE.cacheRead) /
        1e6;
    }
    spent += searches * SEARCH_USD;
  }
  function guard() {
    if (spent >= maxUsd) throw new BudgetExceeded(`Pipeline budget of $${maxUsd} reached (spent ~$${spent.toFixed(2)})`);
  }
  function refusalCheck(msg: { stop_reason: string | null; stop_details?: unknown }) {
    if (msg.stop_reason === 'refusal') {
      throw new Error(`Model declined the request: ${JSON.stringify(msg.stop_details ?? {})}`);
    }
  }

  return {
    spentUsd: () => spent,

    async triage(prompt) {
      guard();
      const res = await client.beta.messages.parse({
        model: MODEL,
        max_tokens: 16000,
        betas: BETAS,
        fallbacks: 'default',
        output_config: { effort: 'medium', format: betaZodOutputFormat(TriageResult) },
        system: TRIAGE_SYSTEM,
        messages: [{ role: 'user', content: prompt }],
      });
      account(res.usage);
      refusalCheck(res);
      if (!res.parsed_output) throw new Error(`Triage returned no parsable output (stop: ${res.stop_reason})`);
      return res.parsed_output;
    },

    async search(query) {
      guard();
      const tools: Anthropic.Beta.BetaToolUnion[] = [{ type: 'web_search_20260209', name: 'web_search', max_uses: 3 }];
      const messages: Anthropic.Beta.BetaMessageParam[] = [
        {
          role: 'user',
          content: `Search the web for: ${query}\nFind the official postmortem, incident report or security advisory if one exists, plus solid reporting from established outlets. Then reply with just "done".`,
        },
      ];
      const results: SearchResult[] = [];
      // pause_turn: resend the paused assistant turn so the server can continue
      for (let turn = 0; turn < 4; turn++) {
        const res = await client.beta.messages.create({
          model: MODEL,
          max_tokens: 4000,
          betas: BETAS,
          fallbacks: 'default',
          output_config: { effort: 'low' },
          tools,
          messages,
        });
        let searches = 0;
        for (const block of res.content) {
          if (block.type === 'web_search_tool_result') {
            searches++;
            // success content is a list of results; an error is a single object
            if (Array.isArray(block.content)) {
              for (const r of block.content) {
                if (r.type === 'web_search_result') results.push({ url: r.url, title: r.title, pageAge: r.page_age });
              }
            }
          }
        }
        account(res.usage, searches);
        refusalCheck(res);
        if (res.stop_reason !== 'pause_turn') break;
        messages.push({ role: 'assistant', content: res.content });
      }
      const seen = new Set<string>();
      return results.filter((r) => (seen.has(r.url) ? false : (seen.add(r.url), true)));
    },

    async generate(system, user, repairNote) {
      guard();
      const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: 'user', content: user }];
      if (repairNote) messages.push({ role: 'user', content: repairNote });
      const res = await client.beta.messages.parse({
        model: MODEL,
        max_tokens: 32000,
        betas: BETAS,
        fallbacks: 'default',
        output_config: { effort: 'high', format: betaZodOutputFormat(GeneratedIncident) },
        // The system prompt (rules + style example) is identical across incidents, so cache it.
        system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral', ttl: '1h' } }],
        messages,
      });
      account(res.usage);
      refusalCheck(res);
      return { data: res.parsed_output, stop: res.stop_reason ?? 'unknown' };
    },
  };
}

export const TRIAGE_SYSTEM = `You triage items from tech news and status feeds for "Broke Prod", an educational archive of major tech outages, security breaches, exploited vulnerabilities and supply chain attacks.

For each candidate decide:
- "generate": a major incident (big company or widely used software, wide impact, CVSS 9+ / actively exploited in a widely deployed product, or a notable supply chain compromise) AND the item already contains, or clearly points to, solid facts: an official postmortem, incident report, vendor or government advisory, or detailed reporting from an established outlet.
- "watch": a major incident, but the facts are not out yet (no root cause, only "investigating", rumours, or a one-line status post). It will be retried next week.
- "skip": not a major incident (routine maintenance, minor regional blips, product announcements, vulnerabilities in niche software, opinion pieces), or a duplicate of an existing archive entry.

Rules:
- If a candidate is about the same incident as an existing archive entry, set duplicate_of to that entry's id and decide "skip".
- Give candidates about the same incident the same group value, and only one of them "generate" (prefer the official source).
- Be selective: the archive wants landmark incidents people will study in interviews, not every outage.
- Use only what is in the candidate text. Do not invent details.`;
