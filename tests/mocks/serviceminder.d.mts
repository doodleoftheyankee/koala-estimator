// Types for the ServiceMinder stand-in (serviceminder.mjs), for the unit tests that start it.
import type { IncomingMessage, ServerResponse } from 'node:http';

export const MOCK_API_KEY: string;
export const MOCK_USER_ID: string;

/** A staff user as /api/user/all sends one (made up). A type, so a test may set users of other shapes too. */
export type MockUser = {
  Id: number;
  Email: string | null;
  Name: string;
  Active: boolean;
  ServiceAgentId: number | null;
  Role: string;
};
export const MOCK_USERS: MockUser[];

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
  unknownUserEcho: boolean;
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
    users: Array<Record<string, unknown>>;
    scenario: MockScenario;
    calls: MockCall[];
    downloads: Map<string, { rowId: number; polls: number; askedAt?: number }>;
    now: () => number;
  };
  set(o: {
    csv?: string;
    proposals?: Array<Record<string, unknown>>;
    roots?: Record<string, number | string | null>;
    users?: Array<Record<string, unknown>>;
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
