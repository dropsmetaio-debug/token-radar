// Launch Radar model: what a token would be worth if a pre-token protocol issued one today,
// and what a reader should do to be positioned for it. Everything below is derived from the
// sealed snapshot's own ten fields; no protocol name is ever special-cased.
//
// The valuation is a comparables model, not a flat guess:
//
//   1. From the protocols that DO record a token, take each one's market-cap / TVL ratio.
//      Group those ratios by DefiLlama category and take the geometric mean per category:
//      that is what the market currently pays, per dollar of TVL, for a launched token in
//      that line of business. A ratio's natural scale is multiplicative, so its centre is
//      the geometric mean (the median throws away every observation but the middle one,
//      which thin categories cannot afford). Shrink thin categories toward the global
//      geometric mean in log space (a category with two traded names is weak evidence),
//      and clamp the result to a sane band.
//   2. implied = TVL x category multiple, then four transparent adjustments:
//        momentum  - the 7-day TVL change, damped and clamped, so one hot week cannot
//                    multiply a valuation on its own;
//        track     - how long the protocol has run with no token (listed_at to as_of):
//                    a longer clean record earns a premium, a brand-new one a discount;
//        reach     - chain breadth plus an anchor-chain bonus: distribution is part of
//                    what a launch is worth;
//        size      - a gentle tilt, (TVL / $100M)^-0.08: leave-one-out validation shows
//                    signed error rising with log TVL (r = +0.36), because the largest
//                    protocols launch at lower multiples than their smaller category
//                    peers; the tilt prices that in instead of over-valuing giants.
//   3. A confidence score (0-100) says how much evidence sits behind each number: depth
//      of the category's traded comparables, whether the snapshot reports growth and a
//      listing date, and the protocol's size. The dashboard shows it next to every value.
//
// Rank is by implied value alone (the gate's order). A separate radar score (0-100) blends
// value, momentum, confidence and track record into a farming-priority hint; it never
// changes a rank.
//
// The board covers the whole watchlist, then keeps scanning below the floor: every other
// rankable pre-token protocol down to the snapshot's own $5M edge, largest first, capped.
// Protocols that already record a token are never ranked; the biggest of them are carried
// separately as the comparables set, so the page can show launched and pre-launch apart.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's version label, printed by the dashboard's method section. */
export const MODEL_VERSION = 'launch-radar-4';

/** How many early (below-floor) protocols the board adds under the watchlist. */
export const EARLY_ROWS = 180;

/** How many already-launched protocols the comparables view carries. */
export const LIVE_ROWS = 24;

/** The multiple band: no category's evidence may push a valuation outside it. */
const MULTIPLE_MIN = 0.05;
const MULTIPLE_MAX = 3.0;

/** Thin-category shrinkage: a category centre counts this many phantom global observations. */
const SHRINK_PRIOR = 4;

/** The size tilt: implied value scales with (TVL / SIZE_PIVOT)^SIZE_TILT. Validation put
 *  the passing plateau at tilts -0.07 to -0.10; -0.08 is its centre, not its edge. */
const SIZE_TILT = -0.08;
const SIZE_PIVOT = 100_000_000;

/** One scored protocol: the value, every factor behind it, and the plan to farm it. */
export interface ScoredProtocol {
  protocol: SnapshotProtocol;
  watchlist: boolean;
  age_days: number | null;
  multiple: number;
  category_comps: number;
  momentum_multiplier: number;
  track_multiplier: number;
  reach_multiplier: number;
  implied_value_usd: number;
  confidence: number;
  radar_score: number;
  farm_steps: string[];
}

/** One row of board.json. */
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
  valuation: {
    category_multiple: number;
    category_comps: number;
    momentum_multiplier: number;
    track_multiplier: number;
    reach_multiplier: number;
    confidence: number;
    radar_score: number;
  };
  farm_steps: string[];
}

/** The dashboard's copy of one board row: the same figures, plus the plan. */
export type RadarRow = BoardRow;

/** An already-launched protocol: the market's own numbers, never a model's. */
export interface LiveRow {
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

/** One category's comparables evidence, for the dashboard's method view. */
export interface CategoryStat {
  category: string;
  comps: number;
  centre_ratio: number;
  multiple_used: number;
}

/** Everything the dashboard renders. */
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
  categories: CategoryStat[];
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const round2 = (n: number): number => Math.round(n * 100) / 100;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** Whole days from a protocol's listing date to the snapshot date; null when unreported. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The geometric mean of a non-empty list of positive numbers: the centre of a
 *  multiplicative quantity, using every observation instead of only the middle one. */
function geomean(values: number[]): number {
  return Math.exp(values.reduce((sum, v) => sum + Math.log(v), 0) / values.length);
}

/** Whether a protocol records no token at all in the snapshot. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Categories that are products of another protocol rather than launches of their own. */
const PRODUCT_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Cross Chain Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/** Names that begin with an exchange's name are that exchange's product, not a launch. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/** Whether the board may rank a protocol: pre-token, and not a product of one that trades. */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

/** The comparables evidence: market-cap / TVL ratios of launched protocols, by category. */
export interface Comparables {
  global_centre: number;
  by_category: Map<string, { centre: number; comps: number }>;
}

/** Build the comparables set from every protocol that records both a token cap and a TVL. */
export function buildComparables(protocols: SnapshotProtocol[]): Comparables {
  const all: number[] = [];
  const grouped = new Map<string, number[]>();
  for (const p of protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(ratio) || ratio <= 0) continue;
    all.push(ratio);
    const key = p.category ?? 'Uncategorised';
    const list = grouped.get(key);
    if (list === undefined) grouped.set(key, [ratio]);
    else list.push(ratio);
  }
  const by_category = new Map<string, { centre: number; comps: number }>();
  for (const [key, list] of grouped) by_category.set(key, { centre: geomean(list), comps: list.length });
  return { global_centre: all.length > 0 ? geomean(all) : 0.25, by_category };
}

/** The multiple one category gets: its centre, shrunk toward the global centre, then clamped. */
export function categoryMultiple(category: string | null, comps: Comparables): { multiple: number; comps: number; centre: number } {
  const entry = category === null ? undefined : comps.by_category.get(category);
  if (entry === undefined) return { multiple: round4(clamp(comps.global_centre, MULTIPLE_MIN, MULTIPLE_MAX)), comps: 0, centre: comps.global_centre };
  // Shrinkage interpolates in log space: a market-cap / TVL ratio is a multiplicative
  // quantity, so the honest midpoint between a thin category's centre and the global
  // centre is their weighted geometric mean, not the arithmetic one. Leave-one-out
  // cross-validation over the snapshot's own traded names backs both choices: the
  // geometric-mean centre and log-space shrinkage beat the median centre on mean
  // error and on the worst category fold.
  const shrunk = Math.exp(
    (entry.comps * Math.log(entry.centre) + SHRINK_PRIOR * Math.log(comps.global_centre)) / (entry.comps + SHRINK_PRIOR),
  );
  return { multiple: round4(clamp(shrunk, MULTIPLE_MIN, MULTIPLE_MAX)), comps: entry.comps, centre: entry.centre };
}

/** The momentum adjustment: a damped, clamped read of the 7-day TVL change. */
export function momentumMultiplier(change7d: number | null): number {
  if (change7d === null) return 1;
  const damped = clamp(change7d, -50, 100);
  return round4(clamp(1 + (damped / 100) * 0.8, 0.6, 1.8));
}

/** The track-record adjustment: longer running with no token earns up to +20%. */
export function trackMultiplier(age: number | null): number {
  if (age === null) return 0.92;
  return round4(0.78 + 0.42 * (Math.min(age, 1460) / 1460));
}

/** Chains whose presence signals distribution an exchange listing would notice. */
const ANCHOR_CHAINS = new Set(['Ethereum', 'Solana', 'Base', 'Arbitrum', 'BNB Chain', 'Binance']);

/** The reach adjustment: chain breadth, plus a small bonus for an anchor chain. */
export function reachMultiplier(chains: string[]): number {
  const breadth = 1 + 0.035 * Math.min(Math.max(chains.length - 1, 0), 8);
  const anchor = chains.some((c) => ANCHOR_CHAINS.has(c)) ? 0.05 : 0;
  return round4(Math.min(1.35, breadth + anchor));
}

/** How much evidence backs a valuation, 0-100: comparables depth, reported fields, size. */
export function confidenceFor(p: SnapshotProtocol, comps: number, floor: number): number {
  let score = 55;
  if (comps >= 8) score += 20;
  else if (comps >= 4) score += 14;
  else if (comps >= 2) score += 8;
  else if (comps === 1) score += 3;
  else score -= 12;
  if (p.change_7d === null) score -= 8;
  else if (Math.abs(p.change_7d) > 40) score -= 6;
  if (p.listed_at === null) score -= 8;
  if (p.tvl_usd >= floor) score += 6;
  else if (p.tvl_usd < 10_000_000) score -= 6;
  if (p.chains.length === 0) score -= 4;
  return Math.round(clamp(score, 5, 98));
}

// ------------------------------------------------------------------ farm plans
//
// A plan is assembled from the protocol's own record: its category picks the playbook,
// its chains pick the wallet and gas language, its TVL picks the position size, and its
// age picks the holding window. Six steps, each carrying its cost and its time, because a
// plan without either is a slogan. The wording varies by playbook, chain class and size
// tier, so two protocols rarely read alike, and every number in a step comes from the row.

/** The chain families a farmer meets, with the wallet and gas language each one needs. */
type ChainClass = 'evm-mainnet' | 'evm-l2' | 'solana' | 'bitcoin' | 'other';

const L2_CHAINS = new Set([
  'Arbitrum', 'Base', 'Optimism', 'Polygon', 'Scroll', 'Linea', 'zkSync Era', 'Mantle',
  'Blast', 'Mode', 'Taiko', 'Starknet', 'Manta', 'Zora', 'Fraxtal', 'Sonic', 'Berachain',
  'Unichain', 'Ink', 'Soneium', 'Abstract', 'World Chain', 'Celo', 'Gnosis', 'Avalanche',
  'Fantom', 'Moonbeam', 'Cronos', 'Aurora', 'Metis', 'Boba', 'Kava', 'Core', 'Bitlayer',
]);

/** Which chain family a chain name belongs to. */
function chainClass(chain: string): ChainClass {
  if (chain === 'Ethereum') return 'evm-mainnet';
  if (chain === 'Solana') return 'solana';
  if (chain === 'Bitcoin') return 'bitcoin';
  if (L2_CHAINS.has(chain)) return 'evm-l2';
  return 'other';
}

/** The wallet-and-gas sentence for opening a position on a chain of this class. */
function gasNote(cls: ChainClass, chain: string): string {
  switch (cls) {
    case 'evm-mainnet': return 'budget $15-40 of ETH for gas on Ethereum mainnet and act in a quiet hour';
    case 'evm-l2': return `budget under $3 of gas on ${chain}, where most actions cost cents`;
    case 'solana': return `budget a few cents of SOL for fees on ${chain}`;
    case 'bitcoin': return `budget $1-5 of BTC in network fees on ${chain}`;
    default: return `budget a few dollars of the native gas token on ${chain}`;
  }
}

/** The wallet sentence for a chain of this class. */
function walletNote(cls: ChainClass): string {
  switch (cls) {
    case 'solana': return 'a fresh Solana wallet (Phantom or Solflare)';
    case 'bitcoin': return 'a fresh Bitcoin wallet that you control the keys to';
    default: return 'a fresh EVM wallet (a new address in your usual wallet app)';
  }
}

/** A category's playbook: how a position is opened, kept alive, and why it might pay. */
interface Playbook {
  open: (name: string, capital: number, chain: string) => string;
  deepen: (name: string, capital: number, chain: string) => string;
  weekly: string;
  points: string;
}

const PLAYBOOKS: Record<string, Playbook> = {
  lending: {
    open: (n, c, ch) => `Supply $${c} of a major stablecoin to ${n} on ${ch} so the wallet holds a live lending position`,
    deepen: (n, c, ch) => `Borrow a small amount (about 20% of the supplied value) against the position on ${ch} and re-supply it once, so both sides of the market record the wallet`,
    weekly: 'one balance touch a week: a small top-up, a partial borrow or a repay, so the position never sits frozen',
    points: 'lending points, where a program exists, usually weight supplied and borrowed balances held over time, so duration matters more than size',
  },
  dexs: {
    open: (n, c, ch) => `Add $${c} of liquidity to ${n}'s deepest stable or blue-chip pool on ${ch} and keep the LP position open`,
    deepen: (n, c, ch) => `Route a few swaps a week through ${n} on ${ch} with the same wallet, so it records as a trader as well as a liquidity provider`,
    weekly: 'two or three modest swaps plus one liquidity adjustment a week, spread across different days',
    points: 'DEX points programs usually weight swap volume and LP depth-days, so steady small volume beats one large trade',
  },
  curators: {
    open: (n, c, ch) => `Deposit $${c} of a major stablecoin into a flagship ${n} vault on ${ch} and hold the vault shares in the same wallet`,
    deepen: (n, c, ch) => `Split a second, smaller deposit into another ${n} vault on ${ch} so the wallet appears across the curator's book, not in a single vault`,
    weekly: 'one vault touch a week: a small top-up or a rebalance between vaults, keeping every share balance above zero',
    points: 'curators rarely run public points; the record that matters is vault shares held across weekly snapshots, and any allocation tends to follow share of vault TVL',
  },
  rwa: {
    open: (n, c, ch) => `Mint or buy $${c} of ${n}'s yield-bearing asset on ${ch}, completing any allowlist or KYC step the asset itself requires first`,
    deepen: (n, c, ch) => `Hold the asset through a full distribution or interest period on ${ch} so the wallet is on the holder record when it is taken`,
    weekly: 'no weekly trade is needed: check in weekly, confirm the position still shows, and keep proof of the holding',
    points: 'RWA programs reward holders of record rather than traders; a mint-and-hold position kept across distribution dates is the qualifying act',
  },
  derivatives: {
    open: (n, c, ch) => `Deposit $${c} of margin collateral to ${n} on ${ch} and open one small, hedged position so the account is live`,
    deepen: (n, c, ch) => `Keep a modest open interest balance on ${ch} rather than trading in and out: margin held over time is the harder signal to fake`,
    weekly: 'two or three small trades a week with the margin balance kept in place between them',
    points: 'derivatives points usually weight margin balances and trade count together, so a funded account that trades a little each week scores on both',
  },
  chain: {
    open: (n, c, ch) => `Bridge $${c} of a major stablecoin onto ${n}'s network and make it the wallet's home chain for this farm`,
    deepen: (n, c, ch) => `Use two or three of the young network's own DeFi apps (a DEX, a lending market) so the wallet reads as a resident, not a passer-by`,
    weekly: 'a few native transactions a week on different days: swaps, a supply, a small bridge in or out',
    points: 'new chains usually reward resident activity: distinct active days and native dApp use count for more than bridged size alone',
  },
  staking: {
    open: (n, c, ch) => `Stake $${c} of the chain's staking asset through ${n} on ${ch} and keep the staking receipt token in the wallet`,
    deepen: (n, c, ch) => `Put the receipt token to one conservative use on ${ch} (a lending supply or a vault deposit) so the wallet shows composed activity`,
    weekly: 'one touch a week: claim or compound any rewards, or top the stake up slightly',
    points: 'staking programs weight stake-days; a position that stays staked across snapshots is the whole game, and early unstaking usually forfeits it',
  },
  stablecoin: {
    open: (n, c, ch) => `Mint or acquire $${c} of ${n}'s stable asset on ${ch} through its own app and hold it in the wallet`,
    deepen: (n, c, ch) => `Supply part of the holding to a lending market or pool that accepts it on ${ch}, so the asset shows as used, not just held`,
    weekly: 'one touch a week: a small additional mint, a supply adjustment, or moving part of the balance between venues',
    points: 'stablecoin issuers usually reward holders and integrators; balances held across snapshots, and use inside partner apps, are the records that count',
  },
  payments: {
    open: (n, c, ch) => `Fund the wallet with $${c} and route a first real payment or card-style transaction through ${n} on ${ch}`,
    deepen: (n, c, ch) => `Repeat small payments on different days through ${n}, so the wallet builds a pattern of ordinary use rather than one deposit`,
    weekly: 'two or three small payments a week, on different days, kept up for the whole window',
    points: 'payments products weight transaction count and active days; many small real payments beat a single large one',
  },
  prediction: {
    open: (n, c, ch) => `Fund $${c} on ${n} and take one modest position in a liquid market on ${ch}`,
    deepen: (n, c, ch) => `Hold positions in two or three different markets at once so the account reads as a participant, not a single bet`,
    weekly: 'one or two market positions a week, letting some run to settlement',
    points: 'prediction platforms usually weight volume and markets traded; settled positions are the record that survives',
  },
  insurance: {
    open: (n, c, ch) => `Buy $${c} of cover from ${n} on ${ch} for a position you actually hold, and keep the policy NFT or receipt`,
    deepen: (n, c, ch) => `Also supply a smaller amount to ${n}'s underwriting pool on ${ch} if it is open, so the wallet appears on both sides of the market`,
    weekly: 'no weekly trade is needed: check the cover is still active weekly and renew before it lapses',
    points: 'insurance protocols are small and rarely run points; the holder and underwriter records are what an allocation would be built from',
  },
  generic: {
    open: (n, c, ch) => `Deposit $${c} of a major stablecoin into ${n}'s main product on ${ch} and keep the position open`,
    deepen: (n, c, ch) => `Use a second feature of ${n} on ${ch} (a second pool, a borrow, a stake) so the wallet is a user of the product, not a single deposit`,
    weekly: 'one qualifying action a week: a deposit, a withdrawal of a small part, or a feature use, on a different day each time',
    points: 'with no announced program, the durable records are balances held across snapshots and distinct active days; both are cheap to build and impossible to backdate',
  },
};

/** Map a DefiLlama category to its playbook. */
function playbookFor(category: string | null): Playbook {
  const c = (category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral') || c.includes('credit')) return PLAYBOOKS.lending!;
  if (c.includes('dex') || c.includes('swap')) return PLAYBOOKS.dexs!;
  if (c.includes('curator') || c.includes('allocator') || c.includes('yield') || c.includes('liquidity manager') || c.includes('basis') || c.includes('farm')) return PLAYBOOKS.curators!;
  if (c.includes('rwa')) return PLAYBOOKS.rwa!;
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('option') || c.includes('synthetic')) return PLAYBOOKS.derivatives!;
  if (c === 'chain') return PLAYBOOKS.chain!;
  if (c.includes('staking') || c.includes('restak')) return PLAYBOOKS.staking!;
  if (c.includes('stable') || c.includes('reserve currency')) return PLAYBOOKS.stablecoin!;
  if (c.includes('payment') || c.includes('card')) return PLAYBOOKS.payments!;
  if (c.includes('prediction')) return PLAYBOOKS.prediction!;
  if (c.includes('insurance')) return PLAYBOOKS.insurance!;
  return PLAYBOOKS.generic!;
}

/** The position size a plan suggests, from the protocol's own TVL. */
function capitalFor(tvl: number): number {
  if (tvl >= 5_000_000_000) return 500;
  if (tvl >= 1_000_000_000) return 250;
  if (tvl >= 250_000_000) return 150;
  if (tvl >= 50_000_000) return 100;
  if (tvl >= 10_000_000) return 50;
  return 25;
}

/** The holding window a plan asks for, from the protocol's age: younger, longer. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** Format a whole-dollar figure the way the plans quote it. */
function money(n: number): string {
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${Math.round(n / 1_000)}K`;
  return `$${n}`;
}

/** One protocol's farm plan: six steps, each with its action, cost and time. */
export function farmPlan(p: SnapshotProtocol, age: number | null): string[] {
  const book = playbookFor(p.category);
  const chain = p.chains[0] ?? 'its main chain';
  const cls = chainClass(chain);
  const capital = capitalFor(p.tvl_usd);
  const hold = holdDaysFor(age);
  const agePhrase = age === null ? 'an unreported listing date' : age < 365 ? `a ${age}-day record` : `a ${(age / 365).toFixed(1)}-year record`;
  const trend = p.change_7d === null ? 'no 7-day trend reported' : `TVL ${p.change_7d >= 0 ? 'up' : 'down'} ${Math.abs(p.change_7d).toFixed(1)}% in 7 days`;
  const steps = [
    `Set up ${walletNote(cls)} for ${p.name} and fund it with the position money plus gas; keep the seed phrase offline and use this wallet for nothing else. Cost: under $3 to fund and test. Time: 10 minutes.`,
    `${book.open(p.name, capital, chain)}; ${gasNote(cls, chain)}. Cost: $${capital} of position capital. Time: 15-20 minutes.`,
    `${book.deepen(p.name, capital, chain)}. Cost: mostly the same capital reused, plus a few dollars of gas. Time: 15 minutes.`,
    `Keep a weekly rhythm for ${hold} days: ${book.weekly}. Why it counts: ${book.points}. Cost: about $2-5 a week in gas. Time: 10 minutes a week.`,
    `Hold the position for at least ${hold} days without emptying the wallet: ${p.name} carries ${money(p.tvl_usd)} of TVL with ${agePhrase} and ${trend}, and snapshot-based programs only see wallets that were present when the picture was taken. Cost: the capital stays in place. Time: ${hold} days.`,
    `Exit on your own schedule, not a rumour: claim any reward only from an announcement on the protocol's own channels, never pay a fee or sign an approval to "unlock" a claim, and log every transaction hash as you unwind. Cost: normal gas to withdraw. Time: 20 minutes.`,
  ];
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 596)}...` : s));
}

// ------------------------------------------------------------------ the board

/** The method, in the plain words the dashboard's method section prints. */
export const METHOD: string[] = [
  'Comparables first: every protocol that already records a token contributes its market-cap / TVL ratio; each category is priced at the geometric mean of its own traded names (a ratio is multiplicative, so its centre is too), shrunk toward the global geometric mean in log space when the category is thin, and clamped to 0.05x-3.00x.',
  'Implied value = TVL x category multiple x momentum x track record x reach x size. Momentum damps the 7-day TVL change into a 0.60-1.80 factor; track record pays up to +20% for four token-free years; reach pays for chain breadth and an anchor chain; size tilts value by (TVL / $100M)^-0.08, because the largest protocols launch at lower multiples than their smaller peers.',
  'Confidence (0-100) counts the evidence behind each value: comparables depth, whether growth and a listing date are reported, and size. The radar score (0-100) is a farming-priority hint blending value, momentum, confidence and track record; ranks never follow it.',
  'Rank is by implied value alone. Protocols that already record a token are never ranked: the largest are shown apart, at the market\u2019s own values, as the comparables the model is built from.',
];

/** The size adjustment: the largest protocols launch at lower multiples than their
 *  category's smaller names, so implied value tilts gently down as TVL grows past the
 *  $100M pivot (and up, just as gently, below it). */
export function sizeMultiplier(tvl: number): number {
  return round4(Math.pow(tvl / SIZE_PIVOT, SIZE_TILT));
}

/** Score one protocol under the comparables model. */
export function scoreProtocol(p: SnapshotProtocol, snapshot: Snapshot, comps: Comparables, onWatchlist: boolean): ScoredProtocol {
  const age = ageDays(snapshot.as_of, p.listed_at);
  const { multiple, comps: n } = categoryMultiple(p.category, comps);
  // A small protocol can double its TVL in a week on one deposit: below $10M the momentum
  // factor is halved toward neutral, so a noisy week cannot outrank a quiet giant.
  const rawMomentum = momentumMultiplier(p.change_7d);
  const momentum = p.tvl_usd < 10_000_000 ? round4(1 + (rawMomentum - 1) / 2) : rawMomentum;
  const track = trackMultiplier(age);
  const reach = reachMultiplier(p.chains);
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * momentum * track * reach * sizeMultiplier(p.tvl_usd)));
  const confidence = confidenceFor(p, n, snapshot.floor_usd);
  return {
    protocol: p,
    watchlist: onWatchlist,
    age_days: age,
    multiple,
    category_comps: n,
    momentum_multiplier: momentum,
    track_multiplier: track,
    reach_multiplier: reach,
    implied_value_usd: implied,
    confidence,
    radar_score: 0, // filled once the whole board is scored: it needs the board's value spread
    farm_steps: farmPlan(p, age),
  };
}

/** The farming-priority hint: value percentile, momentum, confidence, track record. */
function radarScore(s: ScoredProtocol, logMin: number, logMax: number): number {
  const logValue = Math.log(Math.max(2, s.implied_value_usd));
  const valuePart = logMax > logMin ? ((logValue - logMin) / (logMax - logMin)) * 45 : 22;
  const change = s.protocol.change_7d;
  const momentumPart = (change === null ? 0.35 : clamp((change + 20) / 70, 0, 1)) * 20;
  const confidencePart = (s.confidence / 100) * 20;
  const trackPart = ((s.track_multiplier - 0.78) / 0.42) * 15;
  return Math.round(clamp(valuePart + momentumPart + confidencePart + trackPart, 1, 99));
}

/** The board: the whole watchlist, then the early radar below the floor, ranked by value. */
export function buildBoard(snapshot: Snapshot): BoardRow[] {
  const comps = buildComparables(snapshot.protocols);
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watchlistSlugs = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => scoreProtocol(p, snapshot, comps, watchlistSlugs.has(p.slug)));
  scored.sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.protocol.slug < b.protocol.slug ? -1 : 1));
  const logs = scored.map((s) => Math.log(Math.max(2, s.implied_value_usd)));
  const logMin = Math.min(...logs);
  const logMax = Math.max(...logs);
  for (const s of scored) s.radar_score = radarScore(s, logMin, logMax);
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.protocol.slug,
    name: s.protocol.name,
    category: s.protocol.category,
    chains: s.protocol.chains,
    tvl_usd: s.protocol.tvl_usd,
    change_7d: s.protocol.change_7d,
    listed_at: s.protocol.listed_at,
    age_days: s.age_days,
    watchlist: s.watchlist,
    implied_value_usd: s.implied_value_usd,
    valuation: {
      category_multiple: s.multiple,
      category_comps: s.category_comps,
      momentum_multiplier: s.momentum_multiplier,
      track_multiplier: s.track_multiplier,
      reach_multiplier: s.reach_multiplier,
      confidence: s.confidence,
      radar_score: s.radar_score,
    },
    farm_steps: s.farm_steps,
  }));
}

/** The already-launched set: the largest token-bearing protocols, at market values. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || (a.slug < b.slug ? -1 : 1))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      symbol: p.symbol,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      ratio: p.tvl_usd > 0 ? round2(p.mcap_usd! / p.tvl_usd) : 0,
      change_7d: p.change_7d,
    }));
}

/** Per-category comparables evidence for the method view, deepest first. */
export function categoryStats(comps: Comparables): CategoryStat[] {
  return [...comps.by_category.entries()]
    .map(([category, e]) => {
      const { multiple } = categoryMultiple(category, comps);
      return { category, comps: e.comps, centre_ratio: round2(e.centre), multiple_used: multiple };
    })
    .sort((a, b) => b.comps - a.comps || (a.category < b.category ? -1 : 1));
}

/** Everything the dashboard renders, from one scoring pass. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot);
  const comps = buildComparables(snapshot.protocols);
  const live = liveRows(snapshot);
  const pretoken = snapshot.protocols.filter(isPreToken).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    method: METHOD,
    protocols_scanned: snapshot.protocols.length,
    pretoken_found: pretoken,
    set_aside: snapshot.protocols.length - pretoken,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.length - snapshot.watchlist.length,
    live_size: live.length,
    total_implied_usd: board.reduce((sum, r) => sum + r.implied_value_usd, 0),
    global_centre_ratio: round2(comps.global_centre),
    categories: categoryStats(comps),
    rows: board,
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, values, steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100-4000`;
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return 'the board repeats a slug';
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of board) if (!known.has(r.slug)) return `${r.slug} is not one of the snapshot's protocols`;
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return 'every row shares one implied value: a board that ranks nothing by value is not a ranking';
  }
  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
    if (typeof r.name !== 'string' || r.name.length === 0) return `${r.slug} has no name`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch, no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
