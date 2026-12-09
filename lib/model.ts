// Launch Radar's valuation model: one frozen DefiLlama snapshot in, one ranked board out.
//
// The question the board answers: if this pre-token protocol launched a token today, what market
// value would the market plausibly give it? The model answers only from the snapshot's own
// figures, in three moves:
//
// 1. A category multiple, learned from the market itself. The snapshot carries 128 protocols whose
//    token already trades at a positive recorded market cap. For each category we take the median
//    market-cap/TVL ratio of those traded peers, read it at a bound of five times the global median
//    (0.2138 across all 128) in either direction, then shrink it toward that global median with
//    weight K = 6, so a category priced by one or two outliers cannot dominate: multiple =
//    (n * bounded_median + 6 * global_median) / (n + 6), clamped to [0.02, 2.50]. The bound matters
//    because a thin category's median can be a data artifact rather than a price: the one traded
//    prediction market's recorded ratio is 400x, because the TVL DefiLlama records for it is a
//    slice of its business, and an unbounded shrink of 400x still prices every pre-token prediction
//    market at the 2.50 cap. Past five times the market-wide median, a ratio is measuring a gap in
//    the record, not a price, so the model reads it as five times and no more. The multiples table
//    on the dashboard prints every category's true raw median beside the multiple used, so the
//    bound is visible wherever it bites. A category with no traded peer uses the global median and
//    says so. Market cap is circulating value, not
//    FDV, so every multiple here is the conservative, already-trading yardstick, not a launch-day
//    ask: published launch guides quote DEX and lending launches at 0.3-2x TVL, while seasoned
//    names trade nearer 0.1-0.5x. We rank by the seasoned yardstick on purpose.
//
// 2. Three adjustments, each a function of the protocol's own record, never of its name:
//    - Momentum: 1 + 0.30 * tanh(change_7d / 30). A week of TVL growth lifts the value, a week of
//      shrinkage cuts it, and tanh keeps a single wild week from counting more than about +/-30%.
//      A protocol with no reported change scores a neutral 1.00.
//    - Breadth: 1 + 0.05 * ln(chains). TVL spread over more chains means more independent user
//      bases a launch can reach; the log keeps a 30-chain bridge from swamping a 3-chain app.
//    - Endurance: 0.80 + 0.30 * ln(1 + age_days) / ln(1 + 1825). Years run with no token is the
//      strongest evidence the TVL is a business and not a mercenary farm; the premium saturates
//      at five years. An unknown listing date scores the board's own median age.
//
//    implied_value_usd = round(TVL * category_multiple * momentum * breadth * endurance)
//
// 3. A universe with the products stripped out. A row must record no token (no CoinGecko id, no
//    symbol) and must not be a wrapped, staked, bridged or exchange product of something that
//    already trades, nor a versioned re-release of another protocol: those are not launches
//    waiting to happen. Every other pre-token protocol in the snapshot is ranked, all the way
//    down to the snapshot's $5M floor: the watchlist is covered, and it is the floor, not the cap.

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

/** One category's traded-peer evidence and the multiple it produces. */
export interface CategoryMultiple {
  category: string;
  comps: number;
  raw_median: number | null;
  multiple: number;
}

/** The model's stated constants and its learned multiples: the dashboard prints all of it. */
export interface ModelInfo {
  version: string;
  global_median: number;
  global_comps: number;
  raw_cap_factor: number;
  shrinkage_k: number;
  multiple_floor: number;
  multiple_cap: number;
  momentum_strength: number;
  momentum_scale: number;
  breadth_per_log_chain: number;
  endurance_floor: number;
  endurance_span: number;
  endurance_horizon_days: number;
  unknown_age_days: number;
  categories: CategoryMultiple[];
}

export const MODEL_VERSION = 'launch-radar-2.2';

const RAW_CAP_FACTOR = 5;
const SHRINKAGE_K = 6;
const MULTIPLE_FLOOR = 0.02;
const MULTIPLE_CAP = 2.5;
const MOMENTUM_STRENGTH = 0.3;
const MOMENTUM_SCALE = 30;
const BREADTH_PER_LOG_CHAIN = 0.05;
const ENDURANCE_FLOOR = 0.8;
const ENDURANCE_SPAN = 0.3;
const ENDURANCE_HORIZON_DAYS = 1825;

/** Categories that are products of another asset or venue, never a launch of their own. */
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** A name that is itself a wrapped or staked product. */
const PRODUCT_NAME = /\b(wrapped|staked|staking)\b/i;

/** Names that begin with an exchange's name are that exchange's product. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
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
  token_status: 'pre-token';
  on_watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  model: {
    category_multiple: number;
    comps: number;
    momentum_multiplier: number;
    breadth_multiplier: number;
    endurance_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's view of one board row: everything the page renders, farm plan included. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  on_watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  category_multiple: number;
  comps: number;
  momentum_multiplier: number;
  breadth_multiplier: number;
  endurance_multiplier: number;
  farm_steps: string[];
}

/** A protocol whose token already trades: a yardstick for the model, never a board row. */
export interface CompRow {
  slug: string;
  name: string;
  category: string | null;
  symbol: string | null;
  tvl_usd: number;
  mcap_usd: number;
  ratio: number;
}

/** Everything the dashboard needs: the board, the yardsticks, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelInfo;
  counts: {
    protocols: number;
    watchlist: number;
    board: number;
    products_set_aside: number;
    already_trading: number;
  };
  rows: RadarRow[];
  comps: CompRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/** A whole day count from `listedAt` to `asOf`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The median of a non-empty list, or null. */
function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Whether a protocol records no token at all: no CoinGecko id and no symbol. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is a wrapped, staked, bridged or exchange product, or a versioned re-release. */
export function isProduct(p: SnapshotProtocol): boolean {
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return true;
  if (VERSIONED.test(p.name)) return true;
  if (PRODUCT_NAME.test(p.name)) return true;
  if (EXCHANGE_PREFIX.test(p.name)) return true;
  return false;
}

/**
 * The category multiples, learned from the snapshot's traded protocols: each category's median
 * market-cap/TVL, shrunk toward the global median by its comp count and clamped to a sane band.
 */
export function learnMultiples(snapshot: Snapshot): { info: Omit<ModelInfo, 'unknown_age_days'>; byCategory: Map<string, CategoryMultiple> } {
  const ratiosByCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    all.push(ratio);
    const key = p.category ?? 'Uncategorized';
    const list = ratiosByCategory.get(key) ?? [];
    list.push(ratio);
    ratiosByCategory.set(key, list);
  }
  const globalMedian = median(all) ?? 0.17;
  const byCategory = new Map<string, CategoryMultiple>();
  const categories: CategoryMultiple[] = [];
  for (const [category, ratios] of [...ratiosByCategory.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const raw = median(ratios)!;
    // The raw median enters the shrinkage bounded at RAW_CAP_FACTOR times the global median in
    // either direction: past that, a thin category's ratio is a gap in the record, not a price.
    const bounded = clamp(raw, globalMedian / RAW_CAP_FACTOR, globalMedian * RAW_CAP_FACTOR);
    const shrunk = (ratios.length * bounded + SHRINKAGE_K * globalMedian) / (ratios.length + SHRINKAGE_K);
    const entry: CategoryMultiple = {
      category,
      comps: ratios.length,
      raw_median: round4(raw),
      multiple: round4(clamp(shrunk, MULTIPLE_FLOOR, MULTIPLE_CAP)),
    };
    byCategory.set(category, entry);
    categories.push(entry);
  }
  return {
    info: {
      version: MODEL_VERSION,
      global_median: round4(globalMedian),
      global_comps: all.length,
      raw_cap_factor: RAW_CAP_FACTOR,
      shrinkage_k: SHRINKAGE_K,
      multiple_floor: MULTIPLE_FLOOR,
      multiple_cap: MULTIPLE_CAP,
      momentum_strength: MOMENTUM_STRENGTH,
      momentum_scale: MOMENTUM_SCALE,
      breadth_per_log_chain: BREADTH_PER_LOG_CHAIN,
      endurance_floor: ENDURANCE_FLOOR,
      endurance_span: ENDURANCE_SPAN,
      endurance_horizon_days: ENDURANCE_HORIZON_DAYS,
      categories,
    },
    byCategory,
  };
}

/** The multiple one protocol's category earns; the global median when the category has no traded peer. */
function multipleFor(p: SnapshotProtocol, byCategory: Map<string, CategoryMultiple>, globalMedian: number): CategoryMultiple {
  const found = byCategory.get(p.category ?? 'Uncategorized');
  if (found !== undefined) return found;
  return { category: p.category ?? 'Uncategorized', comps: 0, raw_median: null, multiple: round4(clamp(globalMedian, MULTIPLE_FLOOR, MULTIPLE_CAP)) };
}

/** The three adjustments and the implied value one protocol gets. */
export function score(
  p: SnapshotProtocol,
  asOf: string,
  multiple: CategoryMultiple,
  unknownAgeDays: number,
): { implied: number; momentum: number; breadth: number; endurance: number; age: number | null } {
  const age = ageDays(asOf, p.listed_at);
  // Each multiplier is rounded to 4 places before it is applied, so the dashboard can re-derive the
  // exact implied value from the figures the board itself states, and a reader can check the two
  // agree to the dollar. The rounding moves a value by less than a hundredth of a per cent.
  const momentum = round4(p.change_7d === null ? 1 : 1 + MOMENTUM_STRENGTH * Math.tanh(p.change_7d / MOMENTUM_SCALE));
  const breadth = round4(1 + BREADTH_PER_LOG_CHAIN * Math.log(Math.max(1, p.chains.length)));
  const ageForModel = Math.min(age ?? unknownAgeDays, ENDURANCE_HORIZON_DAYS);
  const endurance = round4(ENDURANCE_FLOOR + (ENDURANCE_SPAN * Math.log(1 + ageForModel)) / Math.log(1 + ENDURANCE_HORIZON_DAYS));
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple.multiple * momentum * breadth * endurance));
  return { implied, momentum, breadth, endurance, age };
}

// ---------------------------------------------------------------------------
// Farm plans. Every step is derived from the protocol's own record: its
// category sets the core action, its first chains set where the actions
// happen and what gas costs there, its TVL sets a sane position size, and
// its age sets how long a qualifying window runs. No name is special-cased.
// ---------------------------------------------------------------------------

/** Rough per-transaction gas in USD on the chains farmers actually pay it on; $1 elsewhere. */
const GAS_BY_CHAIN: Record<string, number> = {
  Ethereum: 6,
  Solana: 0.05,
  'BNB Chain': 0.4,
  Polygon: 0.05,
  'Polygon zkEVM': 0.1,
  Avalanche: 0.4,
  Arbitrum: 0.25,
  Base: 0.15,
  Optimism: 0.2,
  'OP Mainnet': 0.2,
  zkSync: 0.25,
  'zkSync Era': 0.25,
  Linea: 0.2,
  Scroll: 0.2,
  Starknet: 0.15,
  Mantle: 0.1,
  Blast: 0.15,
  Mode: 0.1,
  Sui: 0.05,
  Aptos: 0.05,
  Tron: 1.2,
  Fantom: 0.1,
  Sonic: 0.05,
  Near: 0.05,
  Cosmos: 0.05,
  Osmosis: 0.05,
  Sei: 0.05,
  Berachain: 0.1,
  Monad: 0.1,
  Hyperliquid: 0.05,
  Bitcoin: 1.5,
};

function gasFor(chain: string): number {
  return GAS_BY_CHAIN[chain] ?? 1;
}

/** A dollar figure the way a farmer writes it: cents under a dollar, whole dollars above. */
function money(n: number): string {
  if (n < 1) return `$${n.toFixed(2)}`;
  if (Number.isInteger(n)) return `$${n}`;
  return `$${n.toFixed(2)}`;
}

/** A position size a small farmer can actually run, scaled to the protocol's own TVL. */
function capitalFor(tvl: number): number {
  if (tvl >= 1_000_000_000) return 500;
  if (tvl >= 250_000_000) return 250;
  if (tvl >= 50_000_000) return 150;
  if (tvl >= 15_000_000) return 75;
  return 40;
}

/** How many weeks a qualifying window runs: younger protocols get the longer runway. */
function weeksFor(age: number | null): number {
  if (age === null) return 8;
  if (age < 180) return 10;
  if (age < 365) return 8;
  if (age < 730) return 6;
  return 5;
}

/** A small deterministic pick from the slug, so phrasing varies across rows but never between runs. */
function pick(slug: string, variants: string[]): string {
  let h = 0;
  for (let i = 0; i < slug.length; i++) h = (h * 31 + slug.charCodeAt(i)) >>> 0;
  return variants[h % variants.length]!;
}

type Archetype = 'lending' | 'dex' | 'yield' | 'derivatives' | 'bridge' | 'chain' | 'rwa' | 'stable' | 'staking' | 'prediction' | 'launchpad' | 'privacy' | 'insurance' | 'other';

function archetypeOf(p: SnapshotProtocol): Archetype {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('prediction')) return 'prediction';
  if (c.includes('launchpad')) return 'launchpad';
  if (c.includes('privacy')) return 'privacy';
  if (c.includes('insurance')) return 'insurance';
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return 'lending';
  if (c.includes('bridge')) return 'bridge';
  if (c === 'chain') return 'chain';
  if (c.includes('dex') || c.includes('liquidity')) return 'dex';
  if (c.includes('derivative') || c.includes('option') || c.includes('synthetic')) return 'derivatives';
  if (c.includes('rwa')) return 'rwa';
  if (c.includes('stable') || c.includes('reserve currency')) return 'stable';
  if (c.includes('restak') || c.includes('staking pool')) return 'staking';
  if (c.includes('yield') || c.includes('curator') || c.includes('allocator') || c.includes('farm') || c.includes('index') || c.includes('basis')) return 'yield';
  return 'other';
}

/** The core position, in the words of the protocol's own category. */
function coreAction(p: SnapshotProtocol, kind: Archetype, capital: number, chain: string): string {
  const n = p.name;
  switch (kind) {
    case 'lending':
      return `Supply ${money(capital)} of USDC as collateral in ${n} on ${chain}, then borrow about ${money(Math.round(capital * 0.4))} against it and re-supply the borrow, so both sides of the market see the wallet`;
    case 'dex':
      return `Add ${money(capital)} of liquidity to ${n}'s busiest stable or blue-chip pool on ${chain}, split evenly across both assets, and leave the LP position untouched`;
    case 'derivatives':
      return `Deposit ${money(capital)} of USDC margin in ${n} on ${chain} and trade small hedged positions both ways, building real volume instead of one directional bet`;
    case 'bridge':
      return `Bridge ${money(capital)} of USDC from Ethereum to ${chain} through ${n}, then bridge a smaller amount back a few days later so the wallet shows round-trip flow`;
    case 'chain':
      return `Bridge ${money(capital)} of ETH or USDC to ${chain} and put it to work in ${n}'s native apps, starting with its main DEX and lending market`;
    case 'rwa':
      return `Mint or buy ${money(capital)} of ${n}'s tokenised asset on ${chain} through its own app and hold the position in the farming wallet`;
    case 'stable':
      return `Mint ${money(capital)} of ${n}'s stable asset on ${chain} against clean collateral, then park half of it in the protocol's own savings or stability pool`;
    case 'staking':
      return `Stake ${money(capital)} of the underlying asset through ${n} on ${chain} and keep the staking receipt in the wallet for the whole window`;
    case 'prediction':
      return `Fund ${money(capital)} of USDC on ${chain} and trade ${n}'s most liquid markets both ways, taking small positions you actually have a view on, so the wallet builds genuine volume and a track record`;
    case 'launchpad':
      return `Commit ${money(capital)} across ${n}'s next launches on ${chain}, completing each sale's registration and KYC steps with the farming wallet well before the snapshot dates`;
    case 'privacy':
      return `Deposit ${money(capital)} into ${n}'s shielded pool on ${chain} from the farming wallet and let the funds sit through several anonymity-set rotations before any withdrawal`;
    case 'insurance':
      return `Underwrite ${money(capital)} of cover in ${n}'s main capital pool on ${chain}, or buy a policy on a position you hold, and keep the stake through the window`;
    case 'yield':
      return `Deposit ${money(capital)} into ${n}'s main vault or curated market on ${chain} and keep the vault shares unmoved for the whole window`;
    default:
      return `Deposit ${money(capital)} of USDC into ${n} on ${chain} through its own app and keep the position open for the whole window`;
  }
}

/**
 * The second, deepening action: a second chain when there is one, a second behaviour when there is
 * not. It returns the chain the action runs on, because step 3's gas is priced on that chain: a
 * repeat position on Ethereum does not cost Base gas, however cheap the first chain was.
 */
function secondAction(p: SnapshotProtocol, kind: Archetype, capital: number): { text: string; chain: string } {
  const n = p.name;
  const first = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  if (p.chains.length >= 2) {
    const chain2 = p.chains[1]!;
    const half = Math.max(20, Math.round(capital / 2));
    return {
      text: `Repeat a smaller ${money(half)} version of the same position on ${chain2}, another chain ${n} is live on, because multi-chain activity is the pattern points programs reward most and snapshot filters notice first`,
      chain: chain2,
    };
  }
  switch (kind) {
    case 'lending':
      return { text: `Vote in ${n}'s governance or delegate to an active delegate, and post in its forum once with the farming wallet, so the wallet reads as a participant and not only a deposit`, chain: first };
    case 'dex':
      return { text: `Route two or three ordinary swaps a week through ${n}'s own interface rather than an aggregator, so the volume is attributed to the wallet directly`, chain: first };
    case 'derivatives':
      return { text: `Keep one small ${n} position open across each weekly snapshot and vary the market you trade, so the wallet's history covers more than a single pair`, chain: first };
    case 'stable':
      return { text: `Provide the minted stable asset as liquidity in ${n}'s main pool, so the wallet both issues and supports the asset across the window`, chain: first };
    case 'yield':
      return { text: `Claim and re-deposit any ${n} vault rewards weekly instead of letting them idle, which compounds the position and adds a fresh transaction to the record`, chain: first };
    case 'prediction':
      return { text: `Settle or roll one resolved ${n} position each week and open a small one in a different market category, so the wallet's record spans the platform instead of a single event`, chain: first };
    case 'chain':
      return { text: `Run one transaction a week in a second native ${n} app, a name service, an NFT mint or its official faucet's follow-on task, so the wallet reads as a resident of the chain and not a passer-by`, chain: first };
    default:
      return { text: `Use one more of ${n}'s own features each week, a claim, a vote or a second deposit, so the wallet's history is a pattern of use and not a single transaction`, chain: first };
  }
}

/** The weekly check, in the words of the protocol's own category: what a farmer verifies, and how. */
function checkStep(p: SnapshotProtocol, kind: Archetype): string {
  const n = p.name;
  const tail = `Reach the page only from ${n}'s own site, never from a search ad or a DM link, and never pay a fee to claim an airdrop. Cost: nothing beyond the gas already counted. Time: 5 minutes a week.`;
  switch (kind) {
    case 'lending':
      return `Every Sunday, check the farming wallet's health factor in ${n} and screenshot the supply and borrow balances into a farm log with the wallet address and dates; top the collateral up before any market move can threaten it. ${tail}`;
    case 'dex':
      return `Every Sunday, open the farming wallet's LP position in ${n}, check the fees it earned and whether it still sits in range, and screenshot both into a farm log with the wallet address and dates. ${tail}`;
    case 'derivatives':
      return `Every Sunday, screenshot the farming wallet's ${n} volume, open interest share and any points balance into a farm log with the wallet address and dates, and close anything you no longer understand. ${tail}`;
    case 'yield':
      return `Every Sunday, check the farming wallet's share price and balance in ${n}'s vault, note any curator or strategy change the app announces, and screenshot both into a farm log with the wallet address and dates. ${tail}`;
    case 'prediction':
      return `Every Sunday, screenshot the farming wallet's ${n} positions, resolved-market record and any rewards balance into a farm log with the wallet address and dates, and withdraw winnings you are not rolling into the next market. ${tail}`;
    case 'chain':
      return `Every Sunday, check the farming wallet's activity on ${n}'s official explorer and ecosystem page, count its active days and distinct contracts, and screenshot the tally into a farm log with the wallet address and dates. ${tail}`;
    case 'stable':
      return `Every Sunday, check that ${n}'s asset still holds its peg, screenshot the farming wallet's minted balance and stability-pool share into a farm log with the wallet address and dates, and be ready to unwind first if the peg slips. ${tail}`;
    case 'rwa':
      return `Every Sunday, check ${n}'s latest NAV or attestation update and the farming wallet's holding, and screenshot both into a farm log with the wallet address, the dates and the next redemption window. ${tail}`;
    case 'staking':
      return `Every Sunday, check the farming wallet's staking balance and rewards in ${n}, note any operator or validator change, and screenshot both into a farm log with the wallet address and dates. ${tail}`;
    case 'launchpad':
      return `Every Sunday, check ${n}'s sale calendar for snapshot and registration dates, confirm the farming wallet is registered for the next one, and screenshot its allocation record into a farm log with the dates. ${tail}`;
    case 'privacy':
      return `Every Sunday, note the size of ${n}'s anonymity set and the farming wallet's shielded balance in a farm log with the dates; a bigger set than when you deposited is the signal the pool is healthy. ${tail}`;
    case 'insurance':
      return `Every Sunday, check ${n}'s pool solvency and any claim filed against the cover the farming wallet underwrites, and screenshot its stake and rewards into a farm log with the wallet address and dates. ${tail}`;
    case 'bridge':
      return `Every Sunday, reconcile the farming wallet's ${n} transfers on the bridge's own explorer, screenshot the completed round trips into a farm log with the wallet address and dates, and chase nothing that shows as pending without a support ticket. ${tail}`;
    default:
      return `Every Sunday, open ${n}'s official points or rewards page and screenshot the farming wallet's balance into a farm log with the wallet address and dates. ${tail}`;
  }
}

/**
 * A protocol's farm plan: five steps, each an action with its cost and its time, all derived from
 * the protocol's record. Step text runs 20..600 characters, as the gate's own model check asks.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const gas = gasFor(chain);
  const capital = capitalFor(p.tvl_usd);
  const weeks = weeksFor(age);
  const kind = archetypeOf(p);
  const weeklyTx = kind === 'dex' || kind === 'derivatives' ? 3 : 2;
  const weeklyCost = Math.max(0.1, gas * weeklyTx);
  const setup = pick(p.slug, [
    `Open a fresh wallet for ${p.name} alone and keep its seed phrase on paper, offline. Fund it on ${chain} with ${money(capital + 25)} of working capital plus gas money, withdrawn from an exchange or bridged in one transfer.`,
    `Start with a clean wallet dedicated to ${p.name}; a wallet that farms everything is the first thing snapshot filters cut. Bring ${money(capital + 25)} onto ${chain} in a single transfer so the funding trail is simple.`,
  ]);
  const second = secondAction(p, kind, capital);
  const secondGas = gasFor(second.chain);
  return [
    `${setup} Cost: about ${money(gas * 2)} of gas for the funding and approval transactions. Time: 15 minutes, once.`,
    `${coreAction(p, kind, capital, chain)}. Cost: ${money(capital)} of capital in the position and about ${money(gas * 2)} of gas. Time: 20 minutes to set up, then it sits.`,
    `${second.text}. Cost: about ${money(secondGas * weeklyTx)} of gas a week while you run it. Time: 10 minutes a week.`,
    `Hold the ${p.name} position for ${weeks} weeks and make ${weeklyTx} small qualifying transactions every week, so the wallet appears in at least ${weeks} separate weekly snapshots instead of one lucky week. Cost: the ${money(capital)} stays locked, plus about ${money(weeklyCost)} of gas a week. Time: ${weeks} weeks of holding, 10 minutes a week.`,
    checkStep(p, kind),
  ];
}

/** The protocols the board ranks, strongest first, with ranks 1..n and every watchlist slug covered. */
export function buildBoard(snapshot: Snapshot): { board: BoardRow[]; model: ModelInfo; productsSetAside: number } {
  const { info, byCategory } = learnMultiples(snapshot);
  const universe = snapshot.protocols.filter((p) => isPreToken(p) && !isProduct(p));
  const ages = universe.map((p) => ageDays(snapshot.as_of, p.listed_at)).filter((a): a is number => a !== null);
  const unknownAgeDays = Math.round(median(ages) ?? 365);
  const watchlist = new Set(snapshot.watchlist);
  const scored = universe.map((p) => {
    const multiple = multipleFor(p, byCategory, info.global_median);
    const s = score(p, snapshot.as_of, multiple, unknownAgeDays);
    return { p, multiple, ...s };
  });
  scored.sort((a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  const board = scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token' as const,
    on_watchlist: watchlist.has(s.p.slug),
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      category_multiple: s.multiple.multiple,
      comps: s.multiple.comps,
      momentum_multiplier: round4(s.momentum),
      breadth_multiplier: round4(s.breadth),
      endurance_multiplier: round4(s.endurance),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age),
  }));
  const productsSetAside = snapshot.protocols.filter((p) => isPreToken(p) && isProduct(p)).length;
  return { board, model: { ...info, unknown_age_days: unknownAgeDays }, productsSetAside };
}

/** The traded protocols the multiples were learned from, largest first, for the dashboard's yardstick view. */
export function compRows(snapshot: Snapshot, limit = 24): CompRow[] {
  return snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0)
    .sort((a, b) => b.mcap_usd! - a.mcap_usd! || (a.slug < b.slug ? -1 : 1))
    .slice(0, limit)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      symbol: p.symbol,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      ratio: round4(p.mcap_usd! / p.tvl_usd),
    }));
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const { board, model, productsSetAside } = buildBoard(snapshot);
  const comps = compRows(snapshot);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    counts: {
      protocols: snapshot.protocols.length,
      watchlist: snapshot.watchlist.length,
      board: board.length,
      products_set_aside: productsSetAside,
      already_trading: snapshot.protocols.filter((p) => !isPreToken(p)).length,
    },
    rows: board.map((r) => ({
      rank: r.rank,
      slug: r.slug,
      name: r.name,
      category: r.category,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      listed_at: r.listed_at,
      on_watchlist: r.on_watchlist,
      age_days: r.age_days,
      implied_value_usd: r.implied_value_usd,
      category_multiple: r.model.category_multiple,
      comps: r.model.comps,
      momentum_multiplier: r.model.momentum_multiplier,
      breadth_multiplier: r.model.breadth_multiplier,
      endurance_multiplier: r.model.endurance_multiplier,
      farm_steps: r.farm_steps,
    })),
    comps,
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
      listed_at: typeof p.listed_at === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.listed_at) ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, shared values, farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
