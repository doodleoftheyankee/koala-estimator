// Quote check (docs/quote-check.md): what a ServiceMinder quote brings in, next to what the same work
// costs the business today. Owner only: nothing here reaches the office, an estimator, a crew or a
// customer, and nothing is ever sent to ServiceMinder.
import type { JobType, ProductCode } from '@/lib/pricing';

/** Quote check's own settings (table quote_check_settings), apart from Pricing. */
export interface QuoteCheckSettings {
  /** What one crew person costs an hour, for work and for driving. */
  crewHourly: number;
  /** The share of a quote that should be left after job costs (0.4 = 40 percent). */
  keepShare: number;
  /** How high a rim joist is taken to be, in feet: ServiceMinder gives its length only. */
  rimHeightFt: number;
  /** The usual drive to a job, one way, in minutes: a ServiceMinder quote does not say it. */
  driveMinutes: number;
}
export const DEFAULT_SETTINGS: QuoteCheckSettings = { crewHourly: 30, keepShare: 0.4, rimHeightFt: 1, driveMinutes: 20 };

export type SizeUnit = 'sqft' | 'lnft';

/** One counted line of a quote or of its accepted change orders. */
export interface QuoteLine {
  proposalId: number;
  lineNo: number;
  lineId: number | null;
  part: string;
  description: string | null;
  notes: string | null;
  quantity: number | null;
  total: number;
  /** How the database reads it for revenue: a rebate the program pays, one taken back, our own discount, or none. */
  reads: 'program' | 'reversal' | 'own' | null;
  /** On a change order (its lines that take money off may take work off). */
  changeOrder: boolean;
}

/** The owner's own size for a line. A size of 0: no work on this line, only its price. */
export interface Correction {
  proposalId: number;
  lineKey: string;
  /** The line it was made for (wordsHash): a line ServiceMinder changed since is read again. */
  wordsHash: string;
  size: number;
  unit: SizeUnit;
  addedR: number | null;
  inches: number | null;
}

export type ProblemCode =
  | 'no_size'
  | 'more_than_one_size'
  | 'size_not_clear'
  | 'dense_pack'
  | 'many_areas'
  | 'no_height'
  | 'no_depth'
  | 'depth_not_clear'
  | 'walls'
  | 'part_and_words_differ'
  | 'attic_size'
  | 'two_jobs'
  | 'adds_or_replaces'
  | 'take_off'
  | 'price_elsewhere'
  | 'not_in_pricing'
  | 'lines_not_read'
  | 'original_missing'
  | 'rebate_not_known'
  | 'nothing_to_check';

export interface Problem {
  code: ProblemCode;
  /** The reason, said the same on the list, on paper and in the download. */
  text: string;
  /** What the owner can type on the line, said beside its form only. */
  how?: string;
}

export interface Size {
  value: number;
  unit: SizeUnit;
  /** The exact words it was read from. */
  words: string;
  from: 'words' | 'notes' | 'quantity' | 'owner' | 'attic';
}

export interface Depth {
  value: number;
  words: string;
  from: 'words' | 'part' | 'owner';
}

export type WorkKind = 'blown' | 'foam' | 'batts' | 'air_sealing' | 'removal';

export interface WorkReading {
  type: 'work';
  kind: WorkKind;
  product: ProductCode;
  place: JobType;
  /** The words name where the work is. */
  placeNamed: boolean;
  size: Size | null;
  /** Blown-in and batts: the R-value added. */
  addedR: Depth | null;
  /** Spray foam (and blown-in when only inches are written). */
  inches: Depth | null;
  /** R-values the words give next to inches: the check holds one against the other at Pricing's R per inch. */
  saysR: Depth[];
  /** Other kinds of work the words name (blown: insulation of any kind): costed only if another line holds them. */
  also: WorkKind[];
  /** Why the line cannot be measured (null: it can). */
  problem: Problem | null;
  /** What was taken as given, in plain sentences. */
  assumed: string[];
}
export type Reading = WorkReading | { type: 'extra'; what: string } | { type: 'money' };

export type Result = 'below' | 'low' | 'ok' | 'unknown';
export const RESULT_LABELS: Record<Result, string> = { below: 'Below job cost', low: 'Low', ok: 'OK', unknown: 'Can’t tell yet' };
export type SaleStatus = 'sold' | 'open' | 'not_sold';
export const STATUS_LABELS: Record<SaleStatus, string> = { sold: 'Sold', open: 'Open', not_sold: 'Not sold' };
export type KindFilter = WorkKind | 'extra';
export const KIND_LABELS: Record<KindFilter, string> = {
  blown: 'Blown-in insulation',
  foam: 'Spray foam',
  batts: 'Batts',
  air_sealing: 'Air sealing',
  removal: 'Removal',
  extra: 'Extras with no Koala cost',
};
