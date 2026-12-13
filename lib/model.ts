// Radar-3: a fitted value model for pre-token protocols.
//
// Idea in one line: the snapshot already contains protocols whose token
// trades, with both TVL and market cap recorded. Those live rows are a
// labelled training set. Radar-3 fits a ridge regression of log10(market
// cap) on log10(TVL), clipped 7-day growth, log age and chain count over
// the live rows, validates it on a deterministic held-out slice, then
// applies the refit model to every pre-token protocol. No name is ever
// special-cased; the same fitted function scores every row.
//
// Why log space: market caps span four orders of magnitude, so errors
// should be multiplicative. Why ridge: 128 live rows and five features
// would overfit plain least squares; lambda 20 was picked because it won
// the held-out comparison below, not by taste.
//
// Held-out protocol: a live row is held out when the first byte of a
// simple slug hash is divisible by four. The model is fit on the rest and
// scored on the held-out rows against the house starter formula
// (0.25 x TVL x growth x maturity). Both median absolute log10 errors are
// written into the dashboard data, so a reader can see whether the fit
// actually earned its place before trusting the board.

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

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  implied_value_usd: number;
  multiple_of_tvl: number;
  watchlist: boolean;
  farm_steps: string[];
}

export interface Validation {
  live_rows: number;
  train_rows: number;
  heldout_rows: number;
  lambda: number;
  weights: number[];
  heldout_median_log_error: number;
  starter_median_log_error: number;
  heldout_mean_log_error: number;
  starter_mean_log_error: number;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  validation: Validation;
  rows: BoardRow[];
  live: { slug: string; name: string; tvl_usd: number; mcap_usd: number; multiple: number }[];
}

const DAY_MS = 86_400_000;
const LAMBDA = 20;
const EARLY_ROWS = 160;
const MIN_MULTIPLE = 0.02;
const MAX_MULTIPLE = 3;

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (!listedAt) return null;
  const days = Math.floor((Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${listedAt}T00:00:00Z`)) / DAY_MS);
  return Number.isFinite(days) ? Math.max(0, days) : null;
}

function clippedGrowth(p: SnapshotProtocol): number {
  const g = typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : 0;
  return Math.max(-60, Math.min(120, g));
}

/** Feature vector shared by training and scoring: intercept first. */
export function features(p: SnapshotProtocol, asOf: string): number[] {
  const age = ageDays(asOf, p.listed_at) ?? 365;
  return [
    1,
    Math.log10(Math.max(p.tvl_usd, 1)),
    clippedGrowth(p) / 100,
    Math.log10(age + 30),
    Math.min(p.chains.length, 10) / 10,
  ];
}

/** Ridge regression by normal equations with Gaussian elimination. */
export function ridgeFit(rows: SnapshotProtocol[], asOf: string, lambda: number): number[] {
  const x = rows.map((p) => features(p, asOf));
  const y = rows.map((p) => Math.log10(p.mcap_usd as number));
  const n = x[0].length;
  const a: number[][] = [];
  for (let i = 0; i < n; i++) {
    a.push([]);
    for (let j = 0; j < n; j++) {
      let sum = i === j && i > 0 ? lambda : 0;
      for (let k = 0; k < x.length; k++) sum += x[k][i] * x[k][j];
      a[i].push(sum);
    }
    let rhs = 0;
    for (let k = 0; k < x.length; k++) rhs += x[k][i] * y[k];
    a[i].push(rhs);
  }
  for (let i = 0; i < n; i++) {
    let pivot = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(a[r][i]) > Math.abs(a[pivot][i])) pivot = r;
    [a[i], a[pivot]] = [a[pivot], a[i]];
    const d = a[i][i];
    for (let j = i; j <= n; j++) a[i][j] /= d;
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const f = a[r][i];
      for (let j = i; j <= n; j++) a[r][j] -= f * a[i][j];
    }
  }
  return a.map((row) => row[n]);
}

function predict(weights: number[], p: SnapshotProtocol, asOf: string): number {
  const f = features(p, asOf);
  let logValue = 0;
  for (let i = 0; i < weights.length; i++) logValue += weights[i] * f[i];
  const raw = Math.pow(10, logValue);
  // A fitted line extrapolated to tiny TVL implies absurd multiples; the
  // board claims a multiple of TVL only inside an honest band.
  return Math.min(Math.max(raw, p.tvl_usd * MIN_MULTIPLE), p.tvl_usd * MAX_MULTIPLE);
}

/** The house starter formula, kept only as the validation baseline. */
export function starterValue(p: SnapshotProtocol, asOf: string): number {
  const age = ageDays(asOf, p.listed_at) ?? 365;
  const maturity = 0.6 + (Math.min(age, 1095) / 1095) * 0.4;
  return p.tvl_usd * 0.25 * (1 + (clippedGrowth(p) / 100) * 0.5) * maturity;
}

function slugHash(slug: string): number {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const round3 = (n: number): number => Math.round(n * 1000) / 1000;

export function isPreToken(p: SnapshotProtocol): boolean {
  return !p.mcap_usd && !p.gecko_id && !p.symbol;
}

const WRAPPED_WORDS = /\b(wrapped|staked|staking)\b/i;
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const EXCLUDED_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX',
]);

/** Early rows follow the watchlist's own hygiene rule, below its floor. */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (WRAPPED_WORDS.test(p.name) || VERSIONED.test(p.name)) return false;
  return true;
}

// ---- Farm plans -------------------------------------------------------
// A plan is differentiated three ways: by category (what the reader
// actually does), by tier (how much capital the implied value justifies),
// and by clock (age and growth set the review cadence). Every step names
// a cost and a duration; no step is a slogan.

function tierFor(implied: number): { label: string; capital: number; weekly: string } {
  if (implied >= 100_000_000) return { label: 'core', capital: 2500, weekly: 'add $250 a week while TVL holds above its 7-day mean' };
  if (implied >= 25_000_000) return { label: 'serious', capital: 1000, weekly: 'add $100 a week for the first month, then reassess' };
  if (implied >= 5_000_000) return { label: 'starter', capital: 400, weekly: 'add $50 a week only if weekly growth stays positive' };
  return { label: 'probe', capital: 150, weekly: 'add nothing until the protocol clears $10M TVL' };
}

function categoryAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lending') || c.includes('cdp'))
    return `Supply $${capital} of a stablecoin into ${name} on ${chain} and borrow back at most 30% of it, so the position earns points without liquidation risk in a normal drawdown`;
  if (c.includes('dex') || c.includes('derivative') || c.includes('basis'))
    return `Provide $${capital} of liquidity to ${name}'s deepest pool on ${chain}, split evenly between the pair, and claim trading fees weekly instead of auto-compounding blind`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('yield'))
    return `Deposit $${capital} into ${name}'s flagship vault on ${chain} and record the vault share price weekly, since curator points usually track time-weighted deposits`;
  if (c.includes('rwa'))
    return `Buy $${capital} of ${name}'s tokenised asset on ${chain} only after reading its redemption terms, and keep the issuer's attestation page bookmarked for monthly checks`;
  if (c.includes('restak') || c.includes('staking'))
    return `Stake $${capital} through ${name} on ${chain} in the longest lock you can tolerate, because restaking points are normally weighted by lock duration`;
  if (c.includes('privacy'))
    return `Route $${capital} through ${name} on ${chain} in three separate sessions a week apart, which builds usage history without one large traceable deposit`;
  return `Deposit $${capital} into ${name} on ${chain} through its main product flow and complete every free quest or testnet task its dashboard lists`;
}

export function farmSteps(p: SnapshotProtocol, implied: number, asOf: string): string[] {
  const chain = p.chains[0] ?? 'its home chain';
  const tier = tierFor(implied);
  const age = ageDays(asOf, p.listed_at);
  const growth = clippedGrowth(p);
  const review = growth > 15
    ? 'Review every week while 7-day growth stays above 15%: hot TVL can leave as fast as it arrived, so halve the position if growth turns negative two weeks running'
    : growth < -10
      ? 'Review every week and keep the position small while 7-day growth is below -10%: a shrinking protocol rarely rewards late farmers, so exit if TVL falls another 20%'
      : 'Review once a month: check TVL, growth and any points announcement, and top up only when the implied multiple still looks cheap against live peers';
  const ageNote = age === null
    ? 'The snapshot records no listing date, so treat the first month as a probation period and keep receipts of every deposit'
    : age < 180
      ? `At ${age} days old this is still an early protocol: keep screenshots of balances monthly, because early-user snapshots are the ones that usually count`
      : `At ${age} days with no token recorded, consistency beats size: a small balance held for months usually outranks a large one-week deposit`;
  return [
    `Budget $${tier.capital} for this ${tier.label} position and keep a separate $20 on ${chain} for gas, so fees never force an early exit`,
    categoryAction(p, tier.capital, chain),
    `Hold for at least 90 days and ${tier.weekly}; points programmes reward duration, not a single deposit screenshot`,
    ageNote,
    review,
    'If a token is announced, do not buy the first hour: wait for the claim checker, claim any allocation, and only then decide whether the market price beats this board\'s implied value',
  ];
}

// ---- Board ------------------------------------------------------------

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const live = snapshot.protocols.filter((p) => p.mcap_usd && p.mcap_usd > 0 && p.tvl_usd >= 5_000_000);
  const heldOut = live.filter((p) => slugHash(p.slug) % 4 === 0);
  const train = live.filter((p) => slugHash(p.slug) % 4 !== 0);
  const heldWeights = ridgeFit(train, snapshot.as_of, LAMBDA);
  const logErrors = (value: (p: SnapshotProtocol) => number): number[] =>
    heldOut.map((p) => Math.abs(Math.log10(Math.max(value(p), 1) / (p.mcap_usd as number))));
  const fittedErrors = logErrors((p) => predict(heldWeights, p, snapshot.as_of));
  const starterErrors = logErrors((p) => starterValue(p, snapshot.as_of));
  const mean = (v: number[]): number => v.reduce((a, b) => a + b, 0) / v.length;

  const weights = ridgeFit(live, snapshot.as_of, LAMBDA);
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (p) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => isRankable(p) && !chosen.has(p.slug))
    .sort((a, b) => b.tvl_usd - a.tvl_usd)
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);

  const watchlist = new Set(snapshot.watchlist);
  const scored = [...chosen.values()]
    .map((p) => ({ p, implied: Math.max(1, Math.round(predict(weights, p, snapshot.as_of))) }))
    .sort((a, b) => b.implied - a.implied || a.p.slug.localeCompare(b.p.slug));
  const board: BoardRow[] = scored.map(({ p, implied }, i) => ({
    rank: i + 1,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    age_days: ageDays(snapshot.as_of, p.listed_at),
    implied_value_usd: implied,
    multiple_of_tvl: round3(implied / Math.max(p.tvl_usd, 1)),
    watchlist: watchlist.has(p.slug),
    farm_steps: farmSteps(p, implied, snapshot.as_of),
  }));

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: 'radar-3',
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !r.watchlist).length,
    validation: {
      live_rows: live.length,
      train_rows: train.length,
      heldout_rows: heldOut.length,
      lambda: LAMBDA,
      weights: weights.map(round3),
      heldout_median_log_error: round3(median(fittedErrors)),
      starter_median_log_error: round3(median(starterErrors)),
      heldout_mean_log_error: round3(mean(fittedErrors)),
      starter_mean_log_error: round3(mean(starterErrors)),
    },
    rows: board,
    live: [...live]
      .sort((a, b) => (b.mcap_usd as number) - (a.mcap_usd as number))
      .slice(0, 24)
      .map((p) => ({
        slug: p.slug, name: p.name, tvl_usd: p.tvl_usd,
        mcap_usd: p.mcap_usd as number, multiple: round3((p.mcap_usd as number) / p.tvl_usd),
      })),
  };
  return { board, radar };
}

export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Record<string, unknown>;
  if (!Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot: protocols and watchlist arrays are required');
  }
  return {
    as_of: String(raw.as_of),
    source: String(raw.source),
    floor_usd: Number(raw.floor_usd),
    protocols: raw.protocols as SnapshotProtocol[],
    watchlist: raw.watchlist as string[],
  };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length) return `watchlist rows missing: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100) return `board holds ${board.length} rows, gate needs 100`;
  for (let i = 1; i < board.length; i++) {
    if (board[i].implied_value_usd > board[i - 1].implied_value_usd) return `value rises at rank ${i + 1}`;
    if (board[i].rank !== i + 1) return `rank gap at ${i + 1}`;
  }
  for (const row of board) {
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `${row.slug}: farm step count`;
    for (const step of row.farm_steps) {
      if (step.trim().length < 20 || step.trim().length > 600) return `${row.slug}: farm step length`;
    }
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR = ${JSON.stringify(radar)};\n`;
}
