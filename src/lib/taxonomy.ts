// Fixed vocabularies from the product spec (sections 5 and 6).
// Kept in one place so the schema, UI and pipeline all agree.

export const INCIDENT_TYPES = ['outage', 'vulnerability', 'attack', 'supply_chain'] as const;

export const ROOT_CAUSES = [
  'config pushed globally',
  'latent bug',
  'memory safety',
  'injection / unsafe parsing',
  'stolen credentials',
  'social engineering',
  'poisoned dependency',
  'unpatched flaw',
  'operator mistake',
  'dates/time/certificates',
  'network control plane',
  'missing MFA',
  'insecure defaults',
  'dependency cascade',
  'not disclosed',
] as const;

export const DIFFICULTIES = ['beginner', 'intermediate', 'advanced'] as const;

export const COMPONENT_KINDS = [
  'server', 'database', 'dns', 'load_balancer', 'cdn', 'network', 'user', 'attacker',
  'code', 'config', 'ci_pipeline', 'package', 'device', 'cloud_region',
] as const;

export const STATES = ['healthy', 'degraded', 'failing', 'down', 'compromised', 'recovering'] as const;

export const QUESTION_TYPES = ['system design', 'behavioural', 'security', 'debugging'] as const;

export const LINK_TYPES = ['postmortem', 'article', 'video', 'report', 'advisory'] as const;

export type IncidentType = (typeof INCIDENT_TYPES)[number];
export type RootCause = (typeof ROOT_CAUSES)[number];

export const TYPE_META: Record<IncidentType, { label: string; color: string; region: string; glyph: string }> = {
  outage: { label: 'Outage', color: 'var(--c-outage)', region: 'Cloud Outages', glyph: '⚡' },
  vulnerability: { label: 'Vulnerability', color: 'var(--c-vuln)', region: 'Exploits', glyph: '⚠' },
  attack: { label: 'Attack', color: 'var(--c-attack)', region: 'Security Breaches', glyph: '☠' },
  supply_chain: { label: 'Supply chain', color: 'var(--c-supply)', region: 'Supply Chain', glyph: '⛓' },
};

export const ERAS = [
  { id: 'early', label: '1988–1999', from: 1988, to: 1999 },
  { id: '2000s', label: '2000–2009', from: 2000, to: 2009 },
  { id: '2010s', label: '2010–2019', from: 2010, to: 2019 },
  { id: '2020s', label: '2020–today', from: 2020, to: 2100 },
] as const;

export function eraOf(date: string) {
  const y = Number(date.slice(0, 4));
  return ERAS.find((e) => y >= e.from && y <= e.to)!;
}
