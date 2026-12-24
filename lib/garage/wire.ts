// What the database gives for the garage screen (garage_screen_read, 20261226000001_garage_screen.sql).
// Strict on purpose: a key nobody planned for is refused, so a later change of the function cannot put
// something new on a TV visitors may see. Pure.
import { z } from 'zod';

const text = z.string().nullable();
const number = z.union([z.number(), z.string().trim().min(1)]).transform(Number).pipe(z.number().finite());
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const garageVisitSchema = z.strictObject({
  days: z.array(ymd),
  starts_at: text,
  timeframe: text,
  street: text,
  town: text,
  crew: text,
  parts: z.array(z.string()),
});

export const garageJobSchema = z.strictObject({
  /** A name for the job on this screen only: never the job's own id. */
  key: z.string().regex(/^[0-9a-f]{12}$/),
  /** signed: a quote signed in Koala; booked: a job booked in ServiceMinder; loose: a booking on no job. */
  kind: z.enum(['signed', 'booked', 'loose']),
  booked: z.boolean(),
  status: z.enum(['scheduled', 'in_progress', 'completed']),
  scheduled_start: ymd.nullable(),
  scheduled_days: number.nullable(),
  started_at: text,
  completed_at: text,
  last_name: text,
  street: text,
  town: text,
  crew: text,
  job_types: z.array(z.string()),
  products: z.array(z.string()),
  work: z.array(z.string()),
  materials: z.array(z.strictObject({ product: z.string(), name: text, qty: number.nullable(), unit: text })),
  visits: z.array(garageVisitSchema),
});
export type GarageJob = z.output<typeof garageJobSchema>;

export const garageReadSchema = z.union([
  z.strictObject({ on: z.literal(false) }),
  z.strictObject({
    on: z.literal(true),
    show: z.strictObject({ last_name: z.boolean(), street: z.boolean() }),
    messages: z.array(z.string()),
    jobs: z.array(garageJobSchema),
  }),
]);
export type GarageRead = z.output<typeof garageReadSchema>;
export type GarageData = Extract<GarageRead, { on: true }>;
