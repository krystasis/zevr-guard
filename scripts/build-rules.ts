import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveOwner } from '../src/background/companies';
import { getDomain, getPublicSuffix } from 'tldts';
import { createSafelist, TENANT_HOSTING } from './safelist';
import { FEED_MAX_DOMAINS } from '../src/shared/limits';
import {
  MALWARE_FEED_POLICY,
  buildPrefixIndex,
  detectTenantHosts,
  guardReason,
  selectMalware,
  type Candidate,
  type GuardContext,
  type SourceKey,
} from './malware-feed';
import { fetchPhishdb, fetchThreatfox, fetchTranco1m, fetchUrlhaus, statusLine } from './malware-sources';
// `s` is omitted for domains carried over from a seed that predates this file:
// we do not know which feed first listed them, and guessing would put a wrong
// attribution in front of the user.
import type { MalwareMeta, MalwareMetaEntry } from '../src/types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = resolve(__dirname, '..');

const MALWARE_SEED_PATH = resolve(ROOT, 'src/data/malware.json');
// Tranco top sites (https://tranco-list.eu, snapshot 2026-07-18, top 10k).
// Feeds the safelist that keeps shared/popular sites out of the malware
// set — see scripts/safelist.ts and docs/sources/tranco.md.
const TRANCO_SNAPSHOT_PATH = resolve(ROOT, 'src/data/tranco.snapshot.json');
// Tranco top 100,000 (snapshot 2026-12-20, docs/sources/tranco.md). Build-only:
// per-source rank protection, the `||` prefix check and the review band for
// the malware list. The snapshot above stays what the extension ships.
const TRANCO_TOP100K_PATH = resolve(ROOT, 'src/data/tranco.top100k.json');
// Per-domain provenance for the malware set: which upstream source listed a
// domain and when it first appeared. Shown on the warning page so a block can
// be traced to something the user can look up, instead of being a bare verdict.
const MALWARE_META_PATH = resolve(ROOT, 'src/data/malware.meta.json');
// The popular-domain guard the extension itself applies to a downloaded feed.
// The build safelist protects what we publish; this protects the user when
// what arrives is not what we published.
const POPULAR_PATH = resolve(ROOT, 'src/data/popular.json');
const POPULAR_COUNT = 10_000;
// The tour's own harmless "threat", deliberately listed so the guided tour on
// the site can show a block happening. The client guard must never drop it.
const TOUR_TEST_DOMAIN = 'zevr-tour-threat.krystasis12.workers.dev';
const BLOCK_RULES_PATH = resolve(ROOT, 'public/rules/block_rules.json');
const ADS_RULES_PATH = resolve(ROOT, 'public/rules/ads_rules.json');
const TRACKING_RULES_PATH = resolve(ROOT, 'public/rules/tracking_rules.json');
const TRACKERS_SEED_PATH = resolve(ROOT, 'src/data/trackers.seed.json');
const TRACKERS_OUTPUT_PATH = resolve(ROOT, 'src/data/trackers.json');
const GEOLITE_COUNTRY_PATH = resolve(ROOT, 'assets/GeoLite2-Country.mmdb');
const GEOLITE_ASN_PATH = resolve(ROOT, 'assets/GeoLite2-ASN.mmdb');
const FLAGS_DIR = resolve(ROOT, 'assets/flags');
// Threat-feed publishing target.
// Defaults to ./lp/public/feed/v1 when present (local dev with LP checked out
// next to this repo). Override with FEED_PUBLISH_DIR to point CI elsewhere.
// When neither exists, feed publishing is skipped (extension build still works).
const LP_FEED_DIR =
  process.env.FEED_PUBLISH_DIR ?? resolve(ROOT, 'lp/public/feed/v1');
const LP_FEED_TRACKERS = resolve(LP_FEED_DIR, 'trackers.json');
const LP_FEED_MALWARE = resolve(LP_FEED_DIR, 'malware.json');
const LP_FEED_MALWARE_META = resolve(LP_FEED_DIR, 'malware.meta.json');
const LP_FEED_MANIFEST = resolve(LP_FEED_DIR, 'feed.json');

function feedPublishEnabled(): boolean {
  if (process.env.FEED_PUBLISH_DIR) return true;
  return existsSync(resolve(ROOT, 'lp'));
}

// Two static rules per domain, matching what the session mirror builds.
const STATIC_RULES_MAX = FEED_MAX_DOMAINS * 2;
const DDG_TDS_URL =
  'https://staticcdn.duckduckgo.com/trackerblocking/v5/current/ios-tds.json';
const DISCONNECT_URL = 'https://services.disconnect.me/disconnect.json';
const EASYPRIVACY_URL = 'https://easylist.to/easylist/easyprivacy.txt';
const EASYLIST_URL = 'https://easylist.to/easylist/easylist.txt';
const ADGUARD_TRACKING_URL =
  'https://filters.adtidy.org/extension/ublock/filters/3.txt';
const GHOSTERY_TRACKERDB_URL =
  'https://github.com/ghostery/trackerdb/releases/latest/download/trackerdb.json';

// Per-ruleset cap. Chrome MV3 gives a global safe limit of 30,000 enabled
// static rules, so we keep each category well under that to leave room for
// the malware ruleset and other extensions.
const CATEGORY_RULES_MAX = 25_000;

// First-party apex domains to *never* block, even if an upstream data source
// has categorised them as advertising/tracking (common for large ad-funded
// services). Subdomains carrying actual ads (e.g. pagead.googlesyndication.com)
// remain blockable because only the apex is allowlisted.
const GLOBAL_DOMAIN_ALLOWLIST = new Set<string>([
  'google.com',
  'www.google.com',
  'youtube.com',
  'www.youtube.com',
  'facebook.com',
  'www.facebook.com',
  'instagram.com',
  'amazon.com',
  'amazon.co.jp',
  'apple.com',
  'icloud.com',
  'microsoft.com',
  'office.com',
  'live.com',
  'bing.com',
  'x.com',
  'www.x.com',
  'twitter.com',
  'linkedin.com',
  'github.com',
  'gitlab.com',
  'bitbucket.org',
  'stackoverflow.com',
  'stackexchange.com',
  'reddit.com',
  'wikipedia.org',
  'cloudflare.com',
  'mozilla.org',
  'chromium.org',
  'wordpress.com',
  'paypal.com',
  'ebay.com',
  'yahoo.com',
  'yahoo.co.jp',
  'dropbox.com',
  'slack.com',
  'zoom.us',
  'pinterest.com',
  'tiktok.com',
  'spotify.com',
  'discord.com',
  'whatsapp.com',
  'telegram.org',
  'twitch.tv',
  'adobe.com',
  'netflix.com',
  'shopify.com',
  'stripe.com',
  'medium.com',
  'nytimes.com',
  'bbc.com',
  'bbc.co.uk',
  'duckduckgo.com',
  'bing.com',
  'openai.com',
  'chatgpt.com',
  'anthropic.com',
  'claude.ai',
]);
const GEOLITE_COUNTRY_URL =
  'https://github.com/P3TERX/GeoLite.mmdb/releases/latest/download/GeoLite2-Country.mmdb';
const GEOLITE_ASN_URL =
  'https://github.com/P3TERX/GeoLite.mmdb/releases/latest/download/GeoLite2-ASN.mmdb';
const TWEMOJI_BASE =
  'https://cdn.jsdelivr.net/gh/jdecked/twemoji@latest/assets/svg';

type BlockRule = {
  id: number;
  priority: number;
  action:
    | { type: 'block' }
    | { type: 'redirect'; redirect: { extensionPath: string } };
  condition: {
    urlFilter: string;
    // Omitted for block rules: the DNR default ("every type except
    // main_frame") also covers ping/beacon, object, csp_report,
    // webtransport, webbundle and other.
    resourceTypes?: string[];
  };
};

interface TrackerEntry {
  company: string;
  category: string;
  prevalence?: number;
}
type TrackerDB = Record<string, TrackerEntry>;

interface DDGTracker {
  domain?: string;
  owner?: { name?: string; displayName?: string };
  prevalence?: number;
  categories?: string[];
}

interface DDGEntity {
  displayName?: string;
  prevalence?: number;
  domains?: string[];
}

interface DDGTDS {
  trackers?: Record<string, DDGTracker>;
  entities?: Record<string, DDGEntity>;
  domains?: Record<string, string>;
}

/**
 * Previous run's provenance, so "first listed" keeps meaning first — not
 * "first seen by the run that happened to write this file". The published
 * feed wins over the local build output: CI starts from a clean checkout.
 */
async function loadPreviousMeta(): Promise<Record<string, MalwareMetaEntry>> {
  for (const path of [LP_FEED_MALWARE_META, MALWARE_META_PATH]) {
    try {
      const raw = JSON.parse(await readFile(path, 'utf8')) as MalwareMeta;
      if (raw?.domains && typeof raw.domains === 'object') return raw.domains;
    } catch {
      // try next source
    }
  }
  return {};
}

async function loadTrancoSnapshot(): Promise<string[]> {
  const raw = await readFile(TRANCO_SNAPSHOT_PATH, 'utf8');
  const list = JSON.parse(raw) as unknown;
  if (!Array.isArray(list) || list.length < 1000) {
    // Refuse to build a feed without the guard rail rather than silently
    // shipping a popular-site block again.
    throw new Error(`[build-rules] tranco snapshot missing or too small: ${TRANCO_SNAPSHOT_PATH}`);
  }
  return list as string[];
}

async function loadTrancoTop100k(): Promise<string[]> {
  const list = JSON.parse(await readFile(TRANCO_TOP100K_PATH, 'utf8')) as unknown;
  if (!Array.isArray(list) || list.length < 50_000) {
    throw new Error(`[build-rules] tranco top-100k missing or too small: ${TRANCO_TOP100K_PATH}`);
  }
  return list as string[];
}

async function loadSeedDomains(): Promise<string[]> {
  // The previous list, for the carry-over. The published feed wins (same
  // order as loadPreviousMeta, so the list and its dates come from the same
  // run); MALWARE_SEED_PATH is the local build output, gitignored.
  const paths = feedPublishEnabled() ? [LP_FEED_MALWARE, MALWARE_SEED_PATH] : [MALWARE_SEED_PATH];
  for (const path of paths) {
    try {
      const raw = await readFile(path, 'utf8');
      return JSON.parse(raw) as string[];
    } catch {
      // try next source
    }
  }
  console.warn('[build-rules] no previous malware list found, starting from the live sources only');
  return [];
}

function buildRules(domains: string[]): BlockRule[] {
  const rules: BlockRule[] = [];
  let id = 1;

  for (const domain of domains) {
    rules.push({
      id: id++,
      priority: 2,
      action: {
        type: 'redirect',
        redirect: {
          extensionPath: `/src/warning/index.html?blocked=${encodeURIComponent(domain)}`,
        },
      },
      condition: {
        urlFilter: `||${domain}`,
        resourceTypes: ['main_frame'],
      },
    });

    rules.push({
      id: id++,
      priority: 1,
      action: { type: 'block' },
      condition: {
        urlFilter: `||${domain}`,
      },
    });

    if (rules.length >= STATIC_RULES_MAX) break;
  }

  return rules;
}

function mapDDGCategory(cats: string[] = []): string {
  const s = cats.map((c) => c.toLowerCase());
  if (s.some((c) => c.includes('fingerprint') || c.includes('session replay')))
    return 'fingerprinting';
  if (
    s.some(
      (c) =>
        c.includes('advertising') ||
        c.includes('ad motivated tracking') ||
        c.includes('ad fraud') ||
        c.includes('action pixels'),
    )
  )
    return 'advertising';
  if (
    s.some(
      (c) =>
        c.includes('analytics') ||
        c.includes('audience measurement') ||
        c.includes('third-party analytics'),
    )
  )
    return 'tracking';
  if (s.some((c) => c.includes('social'))) return 'social';
  if (s.some((c) => c.includes('tag manager'))) return 'tracking';
  if (s.some((c) => c.includes('cdn') || c.includes('content delivery'))) return 'cdn';
  if (s.some((c) => c.includes('maps'))) return 'maps';
  if (s.some((c) => c.includes('video') || c.includes('embedded'))) return 'embed';
  if (s.some((c) => c.includes('payment'))) return 'payment';
  if (s.some((c) => c.includes('consent'))) return 'consent';
  if (s.some((c) => c.includes('sso') || c.includes('federated login'))) return 'login';
  if (s.some((c) => c.includes('support chat') || c.includes('customer interaction')))
    return 'chat';
  return cats[0]?.toLowerCase() ?? 'other';
}

interface DisconnectJSON {
  categories?: Record<string, Array<Record<string, Record<string, string[]>>>>;
}

function mapDisconnectCategory(cat: string): string {
  const c = cat.toLowerCase();
  if (c.includes('advert')) return 'advertising';
  if (c.includes('analytic')) return 'tracking';
  if (c.includes('social')) return 'social';
  if (c.includes('fingerprint')) return 'fingerprinting';
  if (c.includes('session')) return 'fingerprinting';
  if (c.includes('crypto')) return 'cryptomining';
  if (c.includes('content')) return 'cdn';
  if (c.includes('disconnect')) return 'tracking';
  return 'tracking';
}

async function fetchDisconnectTrackers(): Promise<TrackerDB> {
  try {
    const res = await fetch(DISCONNECT_URL, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`Disconnect ${res.status}`);
    const data = (await res.json()) as DisconnectJSON;
    const db: TrackerDB = {};
    for (const [categoryName, entries] of Object.entries(data.categories ?? {})) {
      const category = mapDisconnectCategory(categoryName);
      for (const entry of entries) {
        for (const [companyName, companyMap] of Object.entries(entry)) {
          for (const [, domains] of Object.entries(companyMap)) {
            if (!Array.isArray(domains)) continue;
            for (const domain of domains) {
              if (typeof domain !== 'string') continue;
              const d = domain.toLowerCase();
              if (!/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(d)) continue;
              if (!db[d]) db[d] = { company: companyName, category };
            }
          }
        }
      }
    }
    return db;
  } catch (err) {
    console.warn(
      '[build-rules] Disconnect fetch failed:',
      (err as Error).message,
    );
    return {};
  }
}

async function fetchABPDomains(
  url: string,
  sourceLabel: string,
): Promise<TrackerDB> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`${sourceLabel} ${res.status}`);
    const text = await res.text();
    const db: TrackerDB = {};
    for (const raw of text.split('\n')) {
      const line = raw.trim();
      if (!line || line.startsWith('!') || line.startsWith('[')) continue;
      if (line.startsWith('@@')) continue; // exception rules
      if (!line.startsWith('||')) continue; // domain anchors only
      const dollarIdx = line.indexOf('$');
      const head = dollarIdx >= 0 ? line.slice(2, dollarIdx) : line.slice(2);
      const cleaned = head.replace(/[/^*].*$/, '');
      if (!cleaned) continue;
      if (cleaned.includes('*') || cleaned.includes('/') || cleaned.includes('?')) continue;
      const d = cleaned.toLowerCase();
      if (!/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(d)) continue;
      if (!db[d]) db[d] = { company: 'Unknown', category: 'tracking' };
    }
    return db;
  } catch (err) {
    console.warn(
      `[build-rules] ${sourceLabel} fetch failed:`,
      (err as Error).message,
    );
    return {};
  }
}

async function fetchEasyPrivacyDomains(): Promise<TrackerDB> {
  return fetchABPDomains(EASYPRIVACY_URL, 'EasyPrivacy');
}

async function fetchAdguardDomains(): Promise<TrackerDB> {
  return fetchABPDomains(ADGUARD_TRACKING_URL, 'AdGuard Tracking');
}

interface GhosteryPattern {
  name?: string;
  category?: string;
  organization?: string | null;
  domains?: string[];
}
interface GhosteryOrganization {
  name?: string;
}
interface GhosteryTrackerDB {
  patterns?: Record<string, GhosteryPattern>;
  organizations?: Record<string, GhosteryOrganization>;
  domains?: Record<string, string>; // domain -> pattern slug
}

function mapGhosteryCategory(category: string | undefined): string {
  const c = (category ?? '').toLowerCase();
  if (c === 'advertising') return 'advertising';
  if (c === 'pornvertising') return 'advertising';
  if (c === 'site_analytics') return 'tracking';
  if (c === 'social_media') return 'social';
  if (c === 'cdn' || c === 'hosting') return 'cdn';
  if (c === 'consent') return 'consent';
  if (c === 'customer_interaction') return 'chat';
  if (c === 'email') return 'tracking';
  if (c === 'audio_video_player') return 'embed';
  if (c === 'essential') return 'cdn';
  if (c === 'extensions') return 'tracking';
  if (c === 'misc') return 'tracking';
  if (c === 'telemetry') return 'tracking';
  if (c === 'adult_advertising') return 'advertising';
  if (c === 'fingerprinting' || c === 'session_replay') return 'fingerprinting';
  return 'tracking';
}

async function fetchGhosteryTrackers(): Promise<TrackerDB> {
  try {
    const res = await fetch(GHOSTERY_TRACKERDB_URL, {
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`Ghostery ${res.status}`);
    const data = (await res.json()) as GhosteryTrackerDB;
    const db: TrackerDB = {};

    const orgName: Record<string, string> = {};
    for (const [slug, org] of Object.entries(data.organizations ?? {})) {
      orgName[slug] = org.name ?? slug;
    }

    const patternMeta: Record<
      string,
      { company: string; category: string }
    > = {};
    for (const [slug, p] of Object.entries(data.patterns ?? {})) {
      const company =
        (p.organization && orgName[p.organization]) ||
        p.name ||
        'Unknown';
      const category = mapGhosteryCategory(p.category);
      patternMeta[slug] = { company, category };
      for (const domain of p.domains ?? []) {
        if (typeof domain !== 'string') continue;
        const d = domain.toLowerCase();
        if (!/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(d)) continue;
        if (!db[d]) db[d] = { company, category };
      }
    }
    for (const [domain, slug] of Object.entries(data.domains ?? {})) {
      const d = domain.toLowerCase();
      if (!/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/i.test(d)) continue;
      if (db[d]) continue;
      const meta = patternMeta[slug];
      if (meta) db[d] = meta;
    }
    return db;
  } catch (err) {
    console.warn(
      '[build-rules] Ghostery trackerdb fetch failed:',
      (err as Error).message,
    );
    return {};
  }
}

async function fetchDDGTrackers(): Promise<TrackerDB> {
  const res = await fetch(DDG_TDS_URL, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`DDG TDS ${res.status}`);
  const data = (await res.json()) as DDGTDS;

  const db: TrackerDB = {};
  const entityDisplayName: Record<string, string> = {};
  for (const [key, ent] of Object.entries(data.entities ?? {})) {
    entityDisplayName[key] = ent?.displayName ?? key;
  }

  for (const [domain, t] of Object.entries(data.trackers ?? {})) {
    const category = mapDDGCategory(t.categories);
    const company =
      t.owner?.displayName?.trim() ||
      t.owner?.name?.trim() ||
      'Unknown';
    db[domain] = {
      company,
      category,
      ...(typeof t.prevalence === 'number' ? { prevalence: t.prevalence } : {}),
    };
  }

  for (const [domain, entityKey] of Object.entries(data.domains ?? {})) {
    if (db[domain]) continue;
    db[domain] = {
      company: entityDisplayName[entityKey] ?? entityKey,
      category: 'other',
    };
  }

  return db;
}

async function buildTrackerDB(): Promise<TrackerDB> {
  let seed: TrackerDB = {};
  if (existsSync(TRACKERS_SEED_PATH)) {
    seed = JSON.parse(await readFile(TRACKERS_SEED_PATH, 'utf8')) as TrackerDB;
  } else {
    console.warn('[build-rules] trackers.seed.json not found, skipping seed');
  }

  let ddg: TrackerDB = {};
  try {
    ddg = await fetchDDGTrackers();
  } catch (err) {
    console.warn(
      '[build-rules] DDG Tracker Radar fetch failed:',
      (err as Error).message,
    );
  }

  const [disconnect, ghostery, adguard, easyPrivacy] = await Promise.all([
    fetchDisconnectTrackers(),
    fetchGhosteryTrackers(),
    fetchAdguardDomains(),
    fetchEasyPrivacyDomains(),
  ]);

  // Precedence (later wins): bare domains → richer metadata
  // seed > DDG (rich) > Ghostery (rich) > Disconnect (rich) > AdGuard (bare) > EasyPrivacy (bare)
  const merged: TrackerDB = {
    ...easyPrivacy,
    ...adguard,
    ...disconnect,
    ...ghostery,
    ...ddg,
    ...seed,
  };

  // ~90% of entries end up with company "Unknown" while a parent domain (or
  // the curated map) often names the owner. Resolve it here so every client
  // — including versions without the runtime fallback — gets real names.
  let resolved = 0;
  for (const [domain, entry] of Object.entries(merged)) {
    if (entry.company && entry.company !== 'Unknown') continue;
    let owner: string | null = null;
    const parts = domain.split('.');
    for (let i = 1; i < parts.length - 1 && !owner; i++) {
      const parent = merged[parts.slice(i).join('.')];
      if (parent && parent.company && parent.company !== 'Unknown') {
        owner = parent.company;
      }
    }
    owner ??= resolveOwner(domain, null);
    if (owner) {
      entry.company = owner;
      resolved++;
    }
  }
  console.log(`[build-rules] resolved owner for ${resolved} Unknown entries`);

  await ensureDir(TRACKERS_OUTPUT_PATH);
  const trackersJSON = JSON.stringify(merged);
  await writeFile(TRACKERS_OUTPUT_PATH, trackersJSON);

  if (feedPublishEnabled()) {
    await ensureDir(LP_FEED_TRACKERS);
    await writeFile(LP_FEED_TRACKERS, trackersJSON);
  }

  console.log(
    `[build-rules] trackers.json: ${Object.keys(merged).length} entries ` +
      `(seed ${Object.keys(seed).length} / DDG ${Object.keys(ddg).length} / ` +
      `Ghostery ${Object.keys(ghostery).length} / Disconnect ${Object.keys(disconnect).length} / ` +
      `AdGuard ${Object.keys(adguard).length} / EasyPrivacy ${Object.keys(easyPrivacy).length})`,
  );

  return merged;
}

async function fetchEasyListDomains(): Promise<TrackerDB> {
  return fetchABPDomains(EASYLIST_URL, 'EasyList');
}

/**
 * The popular-domain guard shipped to the extension. It cannot run the public
 * suffix list itself, so the split is made here:
 *
 * - `subtree` — ordinary sites. Anything under them is the same site, so a
 *   feed entry naming `login.steamcommunity.com` is refused along with the
 *   apex.
 * - `apexOnly` — shared hosting (workers.dev, duckdns.org, on.aws …). Every
 *   tenant is a different site and the feed is full of malicious ones, so only
 *   a rule naming the provider itself is refused.
 * - `pinned` — ours, and must survive whatever the lists say.
 */
function buildPopularGuard(tranco: string[]): {
  subtree: string[];
  apexOnly: string[];
  pinned: string[];
} {
  const subtree: string[] = [];
  const apexOnly: string[] = [];
  for (const domain of tranco.slice(0, POPULAR_COUNT)) {
    const isSharedSuffix =
      getPublicSuffix(domain, { allowPrivateDomains: true }) === domain;
    (isSharedSuffix ? apexOnly : subtree).push(domain);
  }
  return { subtree, apexOnly, pinned: [TOUR_TEST_DOMAIN] };
}

function buildCategoryRules(domains: string[]): BlockRule[] {
  const rules: BlockRule[] = [];
  // NB: main_frame stays unblocked. Omitting resourceTypes matches every
  // other type (the DNR default), so these categories only block the
  // sub-resources ads / trackers pull in — including ping/beacon — while
  // the user is still free to navigate to the top-level page (matches
  // uBlock Origin behaviour for this list).
  let id = 1;
  for (const domain of domains) {
    if (GLOBAL_DOMAIN_ALLOWLIST.has(domain)) continue;
    rules.push({
      id: id++,
      priority: 1,
      action: { type: 'block' },
      condition: {
        urlFilter: `||${domain}`,
      },
    });
    if (rules.length >= CATEGORY_RULES_MAX) break;
  }
  return rules;
}

const TRACKING_CATEGORIES = new Set([
  'tracking',
  'analytics',
  'fingerprinting',
  'social',
]);

// Categories that describe infrastructure rather than advertising. When the
// tracker DB says a domain is one of these, an EasyList hit on it is an
// artefact of our own extraction, not a verdict about the domain.
const INFRASTRUCTURE_CATEGORIES = new Set([
  'cdn',
  'embed',
  'maps',
  'video',
  'payment',
  'consent',
  'login',
  'chat',
  'monitoring',
  'other',
]);

/**
 * A category block is a whole-domain block, so it needs evidence that the
 * domain really is what the list says. Without this, `||amazonaws.com`,
 * `||googleapis.com` and `||workers.dev` all ended up in the rulesets:
 * turning on "Advertising" would have broken every site serving assets from
 * S3 or Google's CDN — the same shared-host failure that put steamcommunity
 * in the malware list, one ruleset over.
 *
 * Evidence is a named owner, a category that is actually about advertising or
 * tracking, and some measured presence on the web — or simply being obscure
 * enough that a mistake costs little. The prevalence bar is deliberately low:
 * real ad networks measure well under 1% (taboola 0.034, outbrain 0.049), so
 * anything higher would throw them out along with the noise.
 */
function hasCategoryEvidence(
  domain: string,
  entry: TrackerEntry | undefined,
  popularRank: Map<string, number>,
): boolean {
  if (!popularRank.has(domain)) return true; // obscure: low blast radius
  if (!entry) return false; // popular and only EasyList says so
  if (INFRASTRUCTURE_CATEGORIES.has(entry.category)) return false;
  const known = !!entry.company && entry.company !== 'Unknown';
  return known && (entry.prevalence ?? 0) >= 0.01;
}

function collectAdvertisingDomains(
  trackers: TrackerDB,
  easyListDomains: TrackerDB,
  popularRank: Map<string, number>,
): string[] {
  const set = new Set<string>();
  for (const [domain, entry] of Object.entries(trackers)) {
    if (entry.category === 'advertising') set.add(domain);
  }
  for (const domain of Object.keys(easyListDomains)) set.add(domain);
  return Array.from(set)
    .filter((d) => hasCategoryEvidence(d, trackers[d], popularRank))
    .sort((a, b) => (trackers[b]?.prevalence ?? 0) - (trackers[a]?.prevalence ?? 0));
}

function collectTrackingDomains(
  trackers: TrackerDB,
  popularRank: Map<string, number>,
): string[] {
  const entries: Array<{ domain: string; prevalence: number }> = [];
  for (const [domain, entry] of Object.entries(trackers)) {
    if (!TRACKING_CATEGORIES.has(entry.category)) continue;
    if (!hasCategoryEvidence(domain, entry, popularRank)) continue;
    entries.push({ domain, prevalence: entry.prevalence ?? 0 });
  }
  // Higher prevalence first so the most-seen trackers win the per-ruleset cap.
  entries.sort((a, b) => b.prevalence - a.prevalence);
  return entries.map((e) => e.domain);
}

async function ensureDir(path: string): Promise<void> {
  const dir = dirname(path);
  if (!existsSync(dir)) await mkdir(dir, { recursive: true });
}

async function downloadFile(url: string, outPath: string): Promise<number> {
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`${url} -> ${res.status}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  await ensureDir(outPath);
  await writeFile(outPath, buf);
  return buf.byteLength;
}

async function downloadGeoLite(): Promise<void> {
  try {
    const [cSize, aSize] = await Promise.all([
      downloadFile(GEOLITE_COUNTRY_URL, GEOLITE_COUNTRY_PATH),
      downloadFile(GEOLITE_ASN_URL, GEOLITE_ASN_PATH),
    ]);
    console.log(
      `[build-rules] GeoLite2: Country ${(cSize / 1024 / 1024).toFixed(1)}MB, ASN ${(aSize / 1024 / 1024).toFixed(1)}MB`,
    );
  } catch (err) {
    console.warn('[build-rules] GeoLite2 download failed:', (err as Error).message);
  }
}

function codeToTwemojiFilename(code: string): string {
  const chars = code.toUpperCase().split('');
  const codepoints = chars.map((c) =>
    (0x1f1e6 + c.charCodeAt(0) - 65).toString(16),
  );
  return codepoints.join('-') + '.svg';
}

async function downloadTwemojiFlags(): Promise<void> {
  const centroids = JSON.parse(
    await readFile(resolve(ROOT, 'src/data/country_centroids.json'), 'utf8'),
  ) as Record<string, [number, number]>;
  const codes = Object.keys(centroids);

  await ensureDir(resolve(FLAGS_DIR, '_'));

  const batchSize = 20;
  let ok = 0;
  let skipped = 0;
  let failed = 0;

  for (let i = 0; i < codes.length; i += batchSize) {
    const batch = codes.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async (code) => {
        const outPath = resolve(FLAGS_DIR, `${code.toLowerCase()}.svg`);
        if (existsSync(outPath)) {
          skipped += 1;
          return;
        }
        const url = `${TWEMOJI_BASE}/${codeToTwemojiFilename(code)}`;
        try {
          const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
          if (!res.ok) {
            failed += 1;
            return;
          }
          const text = await res.text();
          await writeFile(outPath, text);
          ok += 1;
        } catch {
          failed += 1;
        }
      }),
    );
  }

  console.log(
    `[build-rules] Twemoji flags: ${ok} downloaded, ${skipped} cached, ${failed} failed`,
  );
}

/**
 * Build the malware list from the three live sources (scripts/malware-feed.ts
 * decides what fills the slots, scripts/malware-sources.ts fetches). Returns
 * the domains, or throws — before anything is written — when every source
 * failed, so the previous list is left exactly as it was.
 */
async function buildMalware(tranco: string[]): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  const outcomes = await Promise.all([fetchThreatfox(today), fetchUrlhaus(today), fetchPhishdb(today)]);
  for (const o of outcomes) {
    const line = statusLine(o);
    if (o.status === 'ok') console.log(line);
    else console.warn(line);
  }
  const ok = outcomes.filter((o) => o.status === 'ok');
  if (ok.length === 0) {
    throw new Error('[build-rules] every malware source failed; the published list is left untouched');
  }
  if (ok.length < outcomes.length) {
    console.warn(
      `[build-rules] WARN malware: ${outcomes.length - ok.length} of ${outcomes.length} sources unavailable; ` +
        'building from the rest (carry-over keeps their entries for ' +
        `${MALWARE_FEED_POLICY.carryOverDays} days)`,
    );
  }
  for (const o of ok) {
    for (const [name, counts] of Object.entries(o.parsed!.breakdown)) {
      const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 12);
      console.log(`[build-rules] ${o.key} ${name}: ${top.map(([k, n]) => `${k}=${n}`).join(' ')}`);
    }
  }

  // Upstream feeds list hosts and a popular site that once hosted one bad
  // file (steamcommunity.com, t.me, cdn.jsdelivr.net) must never become a
  // whole-site block. Today's Tranco top 10k is protected on top of the
  // snapshot the extension ships, so neither a stale nor a fresh list lets
  // a popular site through.
  // Today's Tranco top 1M (one download a day). Without it the committed
  // top-100k snapshot stands in, and the rules that need the deeper ranking
  // (URLhaus: anything in the top 1M) refuse rather than guess.
  const daily = await fetchTranco1m();
  if (!daily.list) console.warn(`[build-rules] WARN tranco top-1m unavailable (${daily.reason}); using the committed top-100k`);
  const trancoFull = daily.list ?? (await loadTrancoTop100k());
  const trancoNow = trancoFull.slice(0, 100_000);
  const protectedList = Array.from(new Set([...tranco.slice(0, 10_000), ...trancoNow.slice(0, 10_000)]));
  const safelist = createSafelist({ popular: protectedList, limit: protectedList.length });
  const rank = new Map<string, number>();
  trancoFull.forEach((d, i) => rank.set(d, i + 1));
  const ctx: GuardContext = {
    safelistWhy: (h) => safelist.why(h),
    rankOf: (d) => rank.get(d),
    rankDepth: trancoFull.length >= 900_000 ? 1_000_000 : trancoFull.length,
    ranked: trancoNow,
    tenantHosting: TENANT_HOSTING,
    clientSubtree: new Set(buildPopularGuard(tranco).subtree),
  };
  const prefixHit = buildPrefixIndex(trancoNow);
  const allRaw: string[] = [];
  for (const o of ok) for (const h of o.rawHosts ?? []) allRaw.push(h);
  const autoTenants = detectTenantHosts(allRaw, ctx.rankOf);
  const newTenants = [...autoTenants].filter((d) => !TENANT_HOSTING.has(d));
  if (newTenants.length > 0) {
    console.log(
      `[build-rules] review: ${newTenants.length} ranked domains host many listed tenants; their apex is refused ` +
        `(add to tenant_hosting?): ${newTenants.slice(0, 30).join(' ')}${newTenants.length > 30 ? ' …' : ''}`,
    );
  }

  const live: Partial<Record<SourceKey, Candidate[]>> = {};
  const dropped: Array<{ host: string; source: SourceKey; reason: string }> = [];
  for (const o of ok) {
    const kept: Candidate[] = [];
    for (const c of o.parsed!.candidates) {
      if (c.host === TOUR_TEST_DOMAIN) continue;
      const reason = guardReason(c.host, c.source, ctx, prefixHit, autoTenants, c.threat);
      if (reason) dropped.push({ host: c.host, source: c.source, reason });
      else kept.push(c);
    }
    live[o.key] = kept;
    o.parsed!.stages.push(['guarded', kept.length]);
  }
  for (const d of dropped) {
    console.log(`[build-rules] safelist dropped ${d.host} (${d.source}: ${d.reason})`);
  }

  const previous = await loadSeedDomains();
  const previousMeta = await loadPreviousMeta();
  const sel = selectMalware({
    today,
    max: FEED_MAX_DOMAINS,
    pinned: [TOUR_TEST_DOMAIN],
    live,
    previous,
    previousMeta,
    refused: (h) => (h === TOUR_TEST_DOMAIN ? null : guardReason(h, null, ctx, prefixHit, autoTenants)),
  });
  for (const r of sel.carryRefused) {
    console.log(`[build-rules] safelist dropped ${r.host} (carry-over: ${r.reason})`);
  }
  // Ranked below the protected band: not dropped (malware earns ranks too),
  // but worth a human glance. Confirmed mistakes go in safelist.manual.json.
  for (const h of sel.domains) {
    const reg = getDomain(h, { allowPrivateDomains: true });
    const r = reg ? rank.get(reg) : undefined;
    if (r !== undefined) {
      console.log(`[build-rules] review: ${h} is blocked but ${reg} ranks #${r} — check it is not a mistake`);
    }
  }
  const capped = sel.domains;
  const perSource = Object.fromEntries(
    (['threatfox', 'urlhaus', 'phishdb'] as SourceKey[]).map((k) => [k, live[k]?.length ?? 'n/a']),
  );
  console.log(
    `[build-rules] malware: ${capped.length} final; slots ${JSON.stringify(sel.slots)}; ` +
      `eligible ${JSON.stringify(perSource)}; no room ${JSON.stringify(sel.overflow)}; ` +
      `guard dropped ${dropped.length}; carry-over expired ${sel.expired.length}, refused ${sel.carryRefused.length}`,
  );

  const meta: MalwareMeta = { generatedAt: new Date().toISOString(), domains: sel.meta };
  if (Object.keys(meta.domains).length !== capped.length) {
    throw new Error('[build-rules] malware meta does not cover the malware set');
  }

  if (process.env.MALWARE_REPORT_PATH) {
    await ensureDir(process.env.MALWARE_REPORT_PATH);
    await writeFile(
      process.env.MALWARE_REPORT_PATH,
      JSON.stringify(
        {
          today,
          policy: MALWARE_FEED_POLICY,
          sources: outcomes.map((o) => ({
            key: o.key,
            status: o.status,
            reason: o.reason,
            stages: o.parsed?.stages,
            breakdown: o.parsed?.breakdown,
            candidates: o.parsed?.candidates.map((c) => ({ h: c.host, seen: c.seen, note: c.note })),
          })),
          eligible: Object.fromEntries(Object.entries(live).map(([k, v]) => [k, v!.map((c) => c.host)])),
          dropped,
          autoTenants: [...autoTenants],
          selection: sel,
        },
        null,
        1,
      ),
    );
  }

  await writeFile(MALWARE_SEED_PATH, JSON.stringify(capped, null, 2) + '\n');
  await writeFile(POPULAR_PATH, JSON.stringify(buildPopularGuard(tranco)));
  await writeFile(MALWARE_META_PATH, JSON.stringify(meta, null, 2) + '\n');

  const rules = buildRules(capped);
  await ensureDir(BLOCK_RULES_PATH);
  await writeFile(BLOCK_RULES_PATH, JSON.stringify(rules, null, 2) + '\n');
  console.log(`[build-rules] wrote ${rules.length} rules`);

  if (feedPublishEnabled()) {
    await ensureDir(LP_FEED_MALWARE);
    await writeFile(LP_FEED_MALWARE, JSON.stringify(capped));
    await writeFile(LP_FEED_MALWARE_META, JSON.stringify(meta));
  }
}

async function main(): Promise<void> {
  const tranco = await loadTrancoSnapshot();
  // The tracker side uses the snapshot the extension ships, as before.
  const popularRank = new Map(tranco.slice(0, 10_000).map((d, i) => [d, i + 1]));

  await buildMalware(tranco);
  // Measuring the malware list alone (MALWARE_ONLY=1) skips the tracker DB,
  // GeoLite and flags downloads, which have nothing to do with it.
  if (process.env.MALWARE_ONLY) return;

  const trackers = await buildTrackerDB();
  await buildCategoryRulesets(trackers, popularRank);
  await writeFeedManifest();
  await downloadGeoLite();
  await downloadTwemojiFlags();
}

async function buildCategoryRulesets(
  trackers: TrackerDB,
  popularRank: Map<string, number>,
): Promise<void> {
  const easyList = await fetchEasyListDomains();

  const adsDomains = collectAdvertisingDomains(trackers, easyList, popularRank);
  const adsRules = buildCategoryRules(adsDomains);
  await ensureDir(ADS_RULES_PATH);
  await writeFile(ADS_RULES_PATH, JSON.stringify(adsRules, null, 2) + '\n');

  const trackingDomains = collectTrackingDomains(trackers, popularRank);
  const trackingRules = buildCategoryRules(trackingDomains);
  await ensureDir(TRACKING_RULES_PATH);
  await writeFile(
    TRACKING_RULES_PATH,
    JSON.stringify(trackingRules, null, 2) + '\n',
  );

  console.log(
    `[build-rules] ads_rules.json: ${adsRules.length} rules ` +
      `(pool ${adsDomains.length}, EasyList ${Object.keys(easyList).length})`,
  );
  console.log(
    `[build-rules] tracking_rules.json: ${trackingRules.length} rules ` +
      `(pool ${trackingDomains.length})`,
  );
}

async function writeFeedManifest(): Promise<void> {
  if (!feedPublishEnabled()) return;
  const manifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    files: {
      trackers: 'trackers.json',
      malware: 'malware.json',
      malwareMeta: 'malware.meta.json',
    },
    // Where malware.json comes from (docs/sources/). MIT asks for the notice
    // to travel with copies; the feed is one.
    attribution: [
      'Malware hosts from abuse.ch URLhaus and ThreatFox (https://abuse.ch/), used under the abuse.ch terms of use',
      'Phishing domains from Phishing.Database (MIT License, Copyright (c) 2018-2025 Mitchell Krog, Nissar Chababy and Phishing.Database Contributors)',
      'Popular-site safelist from the Tranco list (https://tranco-list.eu/)',
    ],
  };
  await ensureDir(LP_FEED_MANIFEST);
  await writeFile(LP_FEED_MANIFEST, JSON.stringify(manifest, null, 2) + '\n');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
