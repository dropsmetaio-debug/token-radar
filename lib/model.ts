// Launch Radar — the comparables model behind the token launch radar.
//
// Model name: launch-radar-4. Everything is derived from the sealed
// snapshot's own figures; no protocol name is ever hardcoded.
//
//   implied = TVL x category multiple x momentum x track record x reach x size
//
// The category multiple is a geometric-mean Mcap/TVL centre for the
// category's traded comparables, shrunk toward the global geometric-mean
// centre in log space (prior weight 4) and clamped to 0.05x-3.00x. A ratio
// is a multiplicative quantity, so its centre is a geometric mean too.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface CategoryCentre {
  category: string;
  comps: number;
  centre_ratio: number;
  multiple: number;
}

export interface Comparables {
  global_centre: number;
  global_comps: number;
  by_category: Map<string, CategoryCentre>;
}

export interface Valuation {
  category_multiple: number;
  category_comps: number;
  momentum_multiplier: number;
  track_multiplier: number;
  reach_multiplier: number;
  confidence: number;
  radar_score: number;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  watchlist: boolean;
  implied_value_usd: number;
  valuation: Valuation;
  farm_steps: string[];
}

export const MODEL_VERSION = 'launch-radar-4';
export const PRIOR_WEIGHT = 4;
export const MULTIPLE_MIN = 0.05;
export const MULTIPLE_MAX = 3.0;
export const SIZE_PIVOT_USD = 100_000_000;
export const SIZE_TILT = -0.08;

const DAY_MS = 86_400_000;
const ANCHOR_CHAINS = new Set(['Ethereum', 'Solana', 'Base', 'Arbitrum', 'BNB Chain', 'Binance']);

export const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
export const round2 = (n: number): number => Math.round(n * 100) / 100;
export const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** Parse and lightly validate the sealed snapshot text. */
export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Snapshot;
  if (!raw || !Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot: expected an object with protocols[] and watchlist[]');
  }
  return raw;
}

/** Whole days between the protocol's listing day and the snapshot day. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Geometric mean of a non-empty list of positive ratios. */
export function geometricMean(values: number[]): number {
  let sum = 0;
  for (const v of values) sum += Math.log(v);
  return Math.exp(sum / values.length);
}

/**
 * Build the comparables set: every protocol that already records a token
 * (mcap present and positive) contributes its Mcap/TVL ratio, grouped by
 * category, with a geometric-mean centre per category and one global centre.
 */
export function buildComparables(protocols: Protocol[]): Comparables {
  const all: number[] = [];
  const grouped = new Map<string, number[]>();
  for (const p of protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(ratio) || ratio <= 0) continue;
    all.push(ratio);
    const key = p.category ?? 'Uncategorised';
    const list = grouped.get(key);
    if (list) list.push(ratio);
    else grouped.set(key, [ratio]);
  }
  const globalCentre = all.length > 0 ? geometricMean(all) : 0.25;
  const byCategory = new Map<string, CategoryCentre>();
  for (const [category, ratios] of grouped) {
    const centre = geometricMean(ratios);
    byCategory.set(category, {
      category,
      comps: ratios.length,
      centre_ratio: centre,
      multiple: shrunkMultiple(centre, ratios.length, globalCentre),
    });
  }
  return { global_centre: globalCentre, global_comps: all.length, by_category: byCategory };
}

/** Log-space shrinkage of a category centre toward the global centre. */
export function shrunkMultiple(centre: number, comps: number, globalCentre: number): number {
  const logBlend = (comps * Math.log(centre) + PRIOR_WEIGHT * Math.log(globalCentre)) / (comps + PRIOR_WEIGHT);
  return round4(clamp(Math.exp(logBlend), MULTIPLE_MIN, MULTIPLE_MAX));
}

/** The multiple a category is priced at; unknown categories use the global centre. */
export function multipleFor(category: string | null, comps: Comparables): { multiple: number; comps: number } {
  if (category === null) return { multiple: round4(clamp(comps.global_centre, MULTIPLE_MIN, MULTIPLE_MAX)), comps: 0 };
  const entry = comps.by_category.get(category);
  if (!entry) return { multiple: round4(clamp(comps.global_centre, MULTIPLE_MIN, MULTIPLE_MAX)), comps: 0 };
  return { multiple: entry.multiple, comps: entry.comps };
}

/** Momentum: the 7-day TVL change damped into a 0.60-1.80 factor. */
export function momentumFor(change7d: number | null, tvlUsd: number): number {
  if (change7d === null) return 1;
  const damped = clamp(change7d, -50, 100);
  const raw = round4(clamp(1 + (damped / 100) * 0.8, 0.6, 1.8));
  // Below $10M TVL one deposit can double a protocol in a week, so the
  // signal is halved toward neutral there.
  return tvlUsd < 10_000_000 ? round4(1 + (raw - 1) / 2) : raw;
}

/** Track record: up to +20% for four token-free years, 0.92 when unreported. */
export function trackFor(age: number | null): number {
  if (age === null) return 0.92;
  return round4(0.78 + 0.42 * (Math.min(age, 1460) / 1460));
}

/** Reach: chain breadth plus a small anchor-chain bonus, capped at 1.35. */
export function reachFor(chains: string[]): number {
  const breadth = 1 + 0.035 * Math.min(Math.max(chains.length - 1, 0), 8);
  const anchor = chains.some((c) => ANCHOR_CHAINS.has(c)) ? 0.05 : 0;
  return round4(Math.min(1.35, breadth + anchor));
}

/** Size tilt: the largest protocols launch at lower multiples than small peers. */
export function sizeFor(tvlUsd: number): number {
  return round4(Math.pow(tvlUsd / SIZE_PIVOT_USD, SIZE_TILT));
}

/**
 * Confidence (0-100): how much evidence stands behind a row's value —
 * comparables depth in its category, its size tier, and whether growth and
 * a listing date are reported at all. A violent 7-day move costs a little.
 */
export function confidenceFor(comps: number, tvlUsd: number, change7d: number | null, age: number | null): number {
  const depth = comps === 0 ? 0 : comps === 1 ? 15 : comps <= 3 ? 20 : comps <= 8 ? 26 : 32;
  const size = tvlUsd >= 50_000_000 ? 12 : tvlUsd >= 10_000_000 ? 6 : 0;
  let score = 21 + depth + size;
  if (change7d !== null) score += 8;
  if (age !== null) score += 8;
  if (change7d !== null && Math.abs(change7d) > 50) score -= 6;
  return clamp(score, 0, 100);
}

/**
 * Radar score (0-100): a farming-priority hint that blends the value itself
 * (log scale), the week's momentum (the raw 7-day change, read on a
 * -25%..+50% scale so one wild week cannot max it out), confidence and
 * track record. It never sets rank: rank is by implied value alone.
 */
export function radarScoreFor(implied: number, change7d: number | null, track: number, confidence: number): number {
  const valueScore = clamp(((Math.log10(Math.max(implied, 1)) - 6) / 3) * 100, 0, 100);
  const momentumScore = change7d === null ? 50 : clamp(((clamp(change7d, -25, 50) + 25) / 75) * 100, 0, 100);
  const trackScore = clamp(((track - 0.78) / 0.42) * 100, 0, 100);
  const blended = 0.4 * valueScore + 0.2 * momentumScore + 0.25 * confidence + 0.15 * trackScore;
  return clamp(Math.round(blended), 0, 100);
}

/** Score one protocol as if pre-token; the row carries rank 0 until board assembly. */
export function scoreProtocol(p: Protocol, snapshot: Snapshot, comps: Comparables, watchlist: boolean): BoardRow {
  const age = ageDays(snapshot.as_of, p.listed_at);
  const { multiple, comps: categoryComps } = multipleFor(p.category, comps);
  const momentum = momentumFor(p.change_7d, p.tvl_usd);
  const track = trackFor(age);
  const reach = reachFor(p.chains);
  const size = sizeFor(p.tvl_usd);
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * momentum * track * reach * size));
  const confidence = confidenceFor(categoryComps, p.tvl_usd, p.change_7d, age);
  const radar = radarScoreFor(implied, p.change_7d, track, confidence);
  return {
    rank: 0,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: [...p.chains],
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    listed_at: p.listed_at,
    age_days: age,
    watchlist,
    implied_value_usd: implied,
    valuation: {
      category_multiple: multiple,
      category_comps: categoryComps,
      momentum_multiplier: momentum,
      track_multiplier: track,
      reach_multiplier: reach,
      confidence,
      radar_score: radar,
    },
    farm_steps: [],
  };
}

// ---------------------------------------------------------------- farm plans
//
// Every row carries a six-step plan assembled from its own record: the
// category picks the playbook, the first chain picks the wallet and the gas
// language, the TVL picks the position size, and the age picks the holding
// window. Each step states a cost and a time, never a slogan.

type Playbook = 'vault' | 'lending' | 'dex' | 'derivatives' | 'staking' | 'stablecoin' | 'rwa' | 'chain' | 'payments' | 'prediction' | 'insurance' | 'generic';

const PLAYBOOK_BY_CATEGORY: Record<string, Playbook> = {
  'Basis Trading': 'vault',
  'Farm': 'vault',
  'Leveraged Farming': 'vault',
  'Liquidity Manager': 'vault',
  'Onchain Capital Allocator': 'vault',
  'Risk Curators': 'vault',
  'Yield': 'vault',
  'Yield Aggregator': 'vault',
  'CDP': 'lending',
  'Collateral Markets': 'lending',
  'Lending': 'lending',
  'Uncollateralized Lending': 'lending',
  'Dexs': 'dex',
  'Indexes': 'dex',
  'Derivatives': 'derivatives',
  'Interest Rate Derivatives': 'derivatives',
  'Restaking': 'staking',
  'Staking Pool': 'staking',
  'Dual-Token Stablecoin': 'stablecoin',
  'Stablecoin Wrapper': 'stablecoin',
  'RWA': 'rwa',
  'Chain': 'chain',
  'Crypto Card Issuer': 'payments',
  'Payments': 'payments',
  'Prediction Market': 'prediction',
  'Insurance': 'insurance',
};

const CHEAP_GAS_CHAINS = new Set([
  'Arbitrum', 'Avalanche', 'Base', 'Berachain', 'Ink', 'Kava', 'Manta',
  'Mantle', 'Polygon', 'Starknet', 'World Chain', 'zkSync Era',
]);

/** How gas on the row's first chain is described in the plan. */
export function gasPhrase(chain: string): string {
  if (chain === 'Ethereum') return '$15-40 of ETH for gas on Ethereum mainnet and act in a quiet hour';
  if (chain === 'Solana') return 'a few cents of SOL for fees on Solana';
  if (chain === 'Bitcoin') return '$1-5 of BTC in network fees on Bitcoin';
  if (CHEAP_GAS_CHAINS.has(chain)) return `under $3 of gas on ${chain}, where most actions cost cents`;
  return `a few dollars of the native gas token on ${chain}`;
}

/** Position size for a farm, scaled to the protocol's TVL. */
export function positionFor(tvlUsd: number): number {
  if (tvlUsd >= 1_000_000_000) return 250;
  if (tvlUsd >= 250_000_000) return 150;
  if (tvlUsd >= 50_000_000) return 100;
  if (tvlUsd >= 10_000_000) return 50;
  return 25;
}

/** Holding window: younger protocols get the longer window. */
export function windowFor(age: number | null): number {
  if (age === null) return 45;
  if (age >= 365) return 30;
  if (age >= 180) return 45;
  return 60;
}

/** Compact TVL for prose: $2.75B at a billion and up, else $513.8M style. */
export function formatTvl(tvlUsd: number): string {
  if (tvlUsd >= 1_000_000_000) return `$${(tvlUsd / 1_000_000_000).toFixed(2)}B`;
  return `$${(tvlUsd / 1_000_000).toFixed(1)}M`;
}

function agePhrase(age: number | null): string {
  if (age === null) return 'an unreported listing date';
  if (age < 365) return `a ${age}-day record`;
  return `a ${(age / 365).toFixed(1)}-year record`;
}

function trendPhrase(change7d: number | null): string {
  if (change7d === null) return 'no 7-day trend reported';
  const direction = change7d >= 0 ? 'up' : 'down';
  return `TVL ${direction} ${Math.abs(change7d).toFixed(1)}% in 7 days`;
}

const STEP_TWO: Record<Playbook, (name: string, chain: string, amount: number, gas: string) => string> = {
  vault: (n, c, a, g) => `Deposit $${a} of a major stablecoin into a flagship ${n} vault on ${c} and hold the vault shares in the same wallet; budget ${g}. Cost: $${a} of position capital. Time: 15-20 minutes.`,
  lending: (n, c, a, g) => `Supply $${a} of a major stablecoin to ${n} on ${c} so the wallet holds a live lending position; budget ${g}. Cost: $${a} of position capital. Time: 15-20 minutes.`,
  dex: (n, c, a, g) => `Add $${a} of liquidity to ${n}'s deepest stable or blue-chip pool on ${c} and keep the LP position open; budget ${g}. Cost: $${a} of position capital. Time: 15-20 minutes.`,
  derivatives: (n, c, a, g) => `Deposit $${a} of margin collateral to ${n} on ${c} and open one small, hedged position so the account is live; budget ${g}. Cost: $${a} of position capital. Time: 15-20 minutes.`,
  staking: (n, c, a, g) => `Stake $${a} of the chain's staking asset through ${n} on ${c} and keep the staking receipt token in the wallet; budget ${g}. Cost: $${a} of position capital. Time: 15-20 minutes.`,
  stablecoin: (n, c, a, g) => `Mint or acquire $${a} of ${n}'s stable asset on ${c} through its own app and hold it in the wallet; budget ${g}. Cost: $${a} of position capital. Time: 15-20 minutes.`,
  rwa: (n, c, a, g) => `Mint or buy $${a} of ${n}'s yield-bearing asset on ${c}, completing any allowlist or KYC step the asset itself requires first; budget ${g}. Cost: $${a} of position capital. Time: 15-20 minutes.`,
  chain: (n, c, a, g) => `Bridge $${a} of a major stablecoin onto ${n}'s network and make it the wallet's home chain for this farm; budget ${g}. Cost: $${a} of position capital. Time: 15-20 minutes.`,
  payments: (n, c, a, g) => `Fund the wallet with $${a} and route a first real payment or card-style transaction through ${n} on ${c}; budget ${g}. Cost: $${a} of position capital. Time: 15-20 minutes.`,
  prediction: (n, c, a, g) => `Fund $${a} on ${n} and take one modest position in a liquid market on ${c}; budget ${g}. Cost: $${a} of position capital. Time: 15-20 minutes.`,
  insurance: (n, c, a, g) => `Buy $${a} of cover from ${n} on ${c} for a position you actually hold, and keep the policy NFT or receipt; budget ${g}. Cost: $${a} of position capital. Time: 15-20 minutes.`,
  generic: (n, c, a, g) => `Deposit $${a} of a major stablecoin into ${n}'s main product on ${c} and keep the position open; budget ${g}. Cost: $${a} of position capital. Time: 15-20 minutes.`,
};

const STEP_THREE: Record<Playbook, (name: string, chain: string) => string> = {
  vault: (n, c) => `Split a second, smaller deposit into another ${n} vault on ${c} so the wallet appears across the curator's book, not in a single vault. Cost: mostly the same capital reused, plus a few dollars of gas. Time: 15 minutes.`,
  lending: (n, c) => `Borrow a small amount (about 20% of the supplied value) against the position on ${c} and re-supply it once, so both sides of the market record the wallet. Cost: mostly the same capital reused, plus a few dollars of gas. Time: 15 minutes.`,
  dex: (n, c) => `Route a few swaps a week through ${n} on ${c} with the same wallet, so it records as a trader as well as a liquidity provider. Cost: mostly the same capital reused, plus a few dollars of gas. Time: 15 minutes.`,
  derivatives: (n, c) => `Keep a modest open interest balance on ${c} rather than trading in and out: margin held over time is the harder signal to fake. Cost: mostly the same capital reused, plus a few dollars of gas. Time: 15 minutes.`,
  staking: (n, c) => `Put the receipt token to one conservative use on ${c} (a lending supply or a vault deposit) so the wallet shows composed activity. Cost: mostly the same capital reused, plus a few dollars of gas. Time: 15 minutes.`,
  stablecoin: (n, c) => `Supply part of the holding to a lending market or pool that accepts it on ${c}, so the asset shows as used, not just held. Cost: mostly the same capital reused, plus a few dollars of gas. Time: 15 minutes.`,
  rwa: (n, c) => `Hold the asset through a full distribution or interest period on ${c} so the wallet is on the holder record when it is taken. Cost: mostly the same capital reused, plus a few dollars of gas. Time: 15 minutes.`,
  chain: () => `Use two or three of the young network's own DeFi apps (a DEX, a lending market) so the wallet reads as a resident, not a passer-by. Cost: mostly the same capital reused, plus a few dollars of gas. Time: 15 minutes.`,
  payments: (n) => `Repeat small payments on different days through ${n}, so the wallet builds a pattern of ordinary use rather than one deposit. Cost: mostly the same capital reused, plus a few dollars of gas. Time: 15 minutes.`,
  prediction: () => `Hold positions in two or three different markets at once so the account reads as a participant, not a single bet. Cost: mostly the same capital reused, plus a few dollars of gas. Time: 15 minutes.`,
  insurance: (n, c) => `Also supply a smaller amount to ${n}'s underwriting pool on ${c} if it is open, so the wallet appears on both sides of the market. Cost: mostly the same capital reused, plus a few dollars of gas. Time: 15 minutes.`,
  generic: (n, c) => `Use a second feature of ${n} on ${c} (a second pool, a borrow, a stake) so the wallet is a user of the product, not a single deposit. Cost: mostly the same capital reused, plus a few dollars of gas. Time: 15 minutes.`,
};

const STEP_FOUR: Record<Playbook, (days: number) => string> = {
  vault: (d) => `Keep a weekly rhythm for ${d} days: one vault touch a week: a small top-up or a rebalance between vaults, keeping every share balance above zero. Why it counts: curators rarely run public points; the record that matters is vault shares held across weekly snapshots, and any allocation tends to follow share of vault TVL. Cost: about $2-5 a week in gas. Time: 10 minutes a week.`,
  lending: (d) => `Keep a weekly rhythm for ${d} days: one balance touch a week: a small top-up, a partial borrow or a repay, so the position never sits frozen. Why it counts: lending points, where a program exists, usually weight supplied and borrowed balances held over time, so duration matters more than size. Cost: about $2-5 a week in gas. Time: 10 minutes a week.`,
  dex: (d) => `Keep a weekly rhythm for ${d} days: two or three modest swaps plus one liquidity adjustment a week, spread across different days. Why it counts: DEX points programs usually weight swap volume and LP depth-days, so steady small volume beats one large trade. Cost: about $2-5 a week in gas. Time: 10 minutes a week.`,
  derivatives: (d) => `Keep a weekly rhythm for ${d} days: two or three small trades a week with the margin balance kept in place between them. Why it counts: derivatives points usually weight margin balances and trade count together, so a funded account that trades a little each week scores on both. Cost: about $2-5 a week in gas. Time: 10 minutes a week.`,
  staking: (d) => `Keep a weekly rhythm for ${d} days: one touch a week: claim or compound any rewards, or top the stake up slightly. Why it counts: staking programs weight stake-days; a position that stays staked across snapshots is the whole game, and early unstaking usually forfeits it. Cost: about $2-5 a week in gas. Time: 10 minutes a week.`,
  stablecoin: (d) => `Keep a weekly rhythm for ${d} days: one touch a week: a small additional mint, a supply adjustment, or moving part of the balance between venues. Why it counts: stablecoin issuers usually reward holders and integrators; balances held across snapshots, and use inside partner apps, are the records that count. Cost: about $2-5 a week in gas. Time: 10 minutes a week.`,
  rwa: (d) => `Keep a weekly rhythm for ${d} days: no weekly trade is needed: check in weekly, confirm the position still shows, and keep proof of the holding. Why it counts: RWA programs reward holders of record rather than traders; a mint-and-hold position kept across distribution dates is the qualifying act. Cost: about $2-5 a week in gas. Time: 10 minutes a week.`,
  chain: (d) => `Keep a weekly rhythm for ${d} days: a few native transactions a week on different days: swaps, a supply, a small bridge in or out. Why it counts: new chains usually reward resident activity: distinct active days and native dApp use count for more than bridged size alone. Cost: about $2-5 a week in gas. Time: 10 minutes a week.`,
  payments: (d) => `Keep a weekly rhythm for ${d} days: two or three small payments a week, on different days, kept up for the whole window. Why it counts: payments products weight transaction count and active days; many small real payments beat a single large one. Cost: about $2-5 a week in gas. Time: 10 minutes a week.`,
  prediction: (d) => `Keep a weekly rhythm for ${d} days: one or two market positions a week, letting some run to settlement. Why it counts: prediction platforms usually weight volume and markets traded; settled positions are the record that survives. Cost: about $2-5 a week in gas. Time: 10 minutes a week.`,
  insurance: (d) => `Keep a weekly rhythm for ${d} days: no weekly trade is needed: check the cover is still active weekly and renew before it lapses. Why it counts: insurance protocols are small and rarely run points; the holder and underwriter records are what an allocation would be built from. Cost: about $2-5 a week in gas. Time: 10 minutes a week.`,
  generic: (d) => `Keep a weekly rhythm for ${d} days: one qualifying action a week: a deposit, a withdrawal of a small part, or a feature use, on a different day each time. Why it counts: with no announced program, the durable records are balances held across snapshots and distinct active days; both are cheap to build and impossible to backdate. Cost: about $2-5 a week in gas. Time: 10 minutes a week.`,
};

/** The six-step farm plan for one scored row. */
export function farmPlan(row: BoardRow): string[] {
  const playbook = PLAYBOOK_BY_CATEGORY[row.category ?? ''] ?? 'generic';
  const chain = row.chains[0] ?? 'Ethereum';
  const amount = positionFor(row.tvl_usd);
  const days = windowFor(row.age_days);
  const wallet = chain === 'Solana'
    ? 'a fresh Solana wallet (Phantom or Solflare)'
    : chain === 'Bitcoin'
      ? 'a fresh Bitcoin wallet that you control the keys to'
      : 'a fresh EVM wallet (a new address in your usual wallet app)';
  return [
    `Set up ${wallet} for ${row.name} and fund it with the position money plus gas; keep the seed phrase offline and use this wallet for nothing else. Cost: under $3 to fund and test. Time: 10 minutes.`,
    STEP_TWO[playbook](row.name, chain, amount, gasPhrase(chain)),
    STEP_THREE[playbook](row.name, chain),
    STEP_FOUR[playbook](days),
    `Hold the position for at least ${days} days without emptying the wallet: ${row.name} carries ${formatTvl(row.tvl_usd)} of TVL with ${agePhrase(row.age_days)} and ${trendPhrase(row.change_7d)}, and snapshot-based programs only see wallets that were present when the picture was taken. Cost: the capital stays in place. Time: ${days} days.`,
    `Exit on your own schedule, not a rumour: claim any reward only from an announcement on the protocol's own channels, never pay a fee or sign an approval to "unlock" a claim, and log every transaction hash as you unwind. Cost: normal gas to withdraw. Time: 20 minutes.`,
  ];
}

// ---------------------------------------------------------------- the board

const SET_ASIDE_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** A protocol records no token yet: neither a Gecko id nor a symbol. */
export function recordsNoToken(p: Protocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

/**
 * Set aside, exactly as the watchlist's own rule sets them aside: wrapped,
 * staked, bridged or versioned products of protocols that already trade.
 */
export function isSetAside(p: Protocol): boolean {
  if (p.category !== null && SET_ASIDE_CATEGORIES.has(p.category)) return true;
  if (VERSION_SUFFIX.test(p.name)) return true;
  if (WRAPPED_WORD.test(p.name)) return true;
  return EXCHANGE_PREFIXES.some((prefix) => p.name.startsWith(prefix));
}

export interface BuiltBoard {
  rows: BoardRow[];
  pretoken_found: number;
  set_aside: number;
  early_size: number;
}

/**
 * Assemble the ranked board: the whole watchlist first, then every
 * rankable pre-token protocol below the floor — the early ones the radar
 * exists to find. Rank is by implied value alone.
 */
export function buildBoard(snapshot: Snapshot, comps: Comparables): BuiltBoard {
  const watch = new Set(snapshot.watchlist);
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen: Protocol[] = [];
  let pretoken = 0;
  for (const p of snapshot.protocols) {
    if (!recordsNoToken(p)) continue;
    pretoken += 1;
    if (watch.has(p.slug)) chosen.push(p);
    else if (p.tvl_usd < snapshot.floor_usd && !isSetAside(p)) chosen.push(p);
  }
  const rows = chosen.map((p) => {
    const row = scoreProtocol(p, snapshot, comps, watch.has(p.slug));
    row.farm_steps = farmPlan(row);
    return row;
  });
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  rows.forEach((row, i) => { row.rank = i + 1; });
  void bySlug;
  return {
    rows,
    pretoken_found: pretoken,
    set_aside: snapshot.protocols.length - pretoken,
    early_size: rows.filter((r) => !r.watchlist).length,
  };
}

// ---------------------------------------------------------------- the dataset

export interface LiveComp {
  slug: string;
  name: string;
  symbol: string | null;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  ratio: number;
  change_7d: number | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  method: string[];
  protocols_scanned: number;
  pretoken_found: number;
  set_aside: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  total_implied_usd: number;
  global_centre_ratio: number;
  categories: { category: string; comps: number; centre_ratio: number; multiple_used: number }[];
  rows: BoardRow[];
  live: LiveComp[];
}

export const METHOD_TEXT: string[] = [
  'Comparables first: every protocol that already records a token contributes its market-cap / TVL ratio; each category is priced at the geometric mean of its own traded names (a ratio is multiplicative, so its centre is too), shrunk toward the global geometric mean in log space when the category is thin, and clamped to 0.05x-3.00x.',
  'Implied value = TVL x category multiple x momentum x track record x reach x size. Momentum damps the 7-day TVL change into a 0.60-1.80 factor; track record pays up to +20% for four token-free years; reach pays for chain breadth and an anchor chain; size tilts value by (TVL / $100M)^-0.08, because the largest protocols launch at lower multiples than their smaller peers.',
  'Confidence (0-100) counts the evidence behind each value: comparables depth, whether growth and a listing date are reported, and size. The radar score (0-100) is a farming-priority hint blending value, momentum, confidence and track record; ranks never follow it.',
  'Rank is by implied value alone. Protocols that already record a token are never ranked: the largest are shown apart, at the market’s own values, as the comparables the model is built from.',
];

/** The dashboard's dataset, built from the same scoring pass as the board. */
export function buildDataset(snapshot: Snapshot, comps: Comparables, board: BuiltBoard): RadarData {
  const categories = [...comps.by_category.values()]
    .map((c) => ({ category: c.category, comps: c.comps, centre_ratio: round2(c.centre_ratio), multiple_used: c.multiple }))
    .sort((a, b) => b.comps - a.comps || (a.category < b.category ? -1 : a.category > b.category ? 1 : 0));
  const live = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || (a.slug < b.slug ? -1 : 1))
    .slice(0, 24)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      symbol: p.symbol,
      category: p.category,
      chains: [...p.chains],
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd as number,
      ratio: round2((p.mcap_usd as number) / p.tvl_usd),
      change_7d: p.change_7d,
    }));
  return {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    method: METHOD_TEXT,
    protocols_scanned: snapshot.protocols.length,
    pretoken_found: board.pretoken_found,
    set_aside: board.set_aside,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.rows.length,
    early_size: board.early_size,
    live_size: live.length,
    total_implied_usd: board.rows.reduce((sum, r) => sum + r.implied_value_usd, 0),
    global_centre_ratio: round2(comps.global_centre),
    categories,
    rows: board.rows,
    live,
  };
}

// ---------------------------------------------------------------- the gate

/** The seven gate rows, checked locally: returns a list of problems (empty = valid). */
export function validateBoard(snapshot: Snapshot, rows: BoardRow[]): string[] {
  const problems: string[] = [];
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  if (rows.length < 100 || rows.length > 4000) problems.push(`board holds ${rows.length} rows, outside 100-4000`);
  const seen = new Set<string>();
  rows.forEach((row, i) => {
    if (!slugs.has(row.slug)) problems.push(`row ${row.slug}: not a snapshot protocol`);
    if (seen.has(row.slug)) problems.push(`row ${row.slug}: slug repeated`);
    seen.add(row.slug);
    if (row.rank !== i + 1) problems.push(`row ${row.slug}: rank ${row.rank}, expected ${i + 1}`);
    if (i > 0 && rows[i - 1].implied_value_usd < row.implied_value_usd) problems.push(`row ${row.slug}: implied value rises with rank`);
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd <= 0) problems.push(`row ${row.slug}: implied value not a positive whole number`);
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) problems.push(`row ${row.slug}: ${row.farm_steps.length} farm steps, outside 3-12`);
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) problems.push(`row ${row.slug}: a farm step is ${len} characters, outside 20-600`);
    }
  });
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) problems.push(`watchlist protocol ${slug} missing from the board`);
  }
  if (rows.length > 1 && rows.every((r) => r.implied_value_usd === rows[0].implied_value_usd)) {
    problems.push('every implied value is the same: the board ranks nothing');
  }
  return problems;
}
