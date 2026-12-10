// Types for the ServiceMinder stand-in (serviceminder.mjs), for the unit tests that start it.
import type { IncomingMessage, ServerResponse } from 'node:http';

export const MOCK_API_KEY: string;
export const MOCK_USER_ID: string;

export interface MockScenario {
  down: boolean;
  queryDown: boolean;
  readyAfterPolls: number;
  neverReady: boolean;
  pageSize: number;
  readyAfterMs: number | null;
  pageReadyAfterMs: number | null;
  dropColumns: string[];
  addColumns: Record<string, Record<string, string>>;
  downloadRefused: boolean;
  queueFull: boolean;
  downloadAs: 'csv' | 'json' | 'zip' | 'octet';
  notJson: boolean;
  queryPageSize: number;
  listDrop: string[];
  cutAfter: number | null;
  noRecords: boolean;
  proposalsDown: boolean;
  proposalsRefused: boolean;
  queryLines: boolean;
  proposalPageSize: number;
  detailsContactNull: boolean;
  detailsRefused: Array<number | string>;
}

export interface MockCall {
  path: string;
  rightKey: boolean;
  body: Record<string, unknown>;
}

export interface ServiceMinderMock {
  state: {
    apiKey: string;
    userId: string;
    csv: string;
    proposals: Array<Record<string, unknown>>;
    roots: Record<string, number | string | null>;
    scenario: MockScenario;
    calls: MockCall[];
    downloads: Map<string, { rowId: number; polls: number; askedAt?: number }>;
    now: () => number;
  };
  set(o: {
    csv?: string;
    proposals?: Array<Record<string, unknown>>;
    roots?: Record<string, number | string | null>;
    scenario?: Partial<MockScenario>;
    apiKey?: string;
    userId?: string;
    now?: () => number;
  }): void;
  reset(): void;
  handle(req: IncomingMessage, res: ServerResponse, prefix?: string): boolean;
  toCsv(rows: string[][]): string;
  parseCsv(text: string): string[][];
}

export function createServiceMinderMock(initial?: {
  csv?: string;
  proposals?: Array<Record<string, unknown>>;
  roots?: Record<string, number | string | null>;
  scenario?: Partial<MockScenario>;
}): ServiceMinderMock;
