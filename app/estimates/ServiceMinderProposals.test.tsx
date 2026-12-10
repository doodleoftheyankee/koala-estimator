// The Estimates page's "From ServiceMinder": nothing before Koala has read a proposal (as before this
// list); a total not read yet is "being read" only while an update reads ServiceMinder, else "not
// known", and the list says plainly that it is what Koala last read. Made-up customers only.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { EstimateProposal, EstimateProposals } from '@/lib/proposals/data';
import { ServiceMinderProposals } from './ServiceMinderProposals';

const item = (over: Partial<EstimateProposal> = {}): EstimateProposal => ({
  id: 640201,
  contactId: 'PC-201',
  customer: 'Robin Madeup',
  address: '2 Madeup Court, Testville',
  proposalDate: '2026-12-01',
  status: 'Open',
  acceptedOn: null,
  open: true,
  title: 'Attic',
  serviceName: 'Residential Retrofit',
  description: null,
  servicePrice: 0,
  tax: 0,
  total: null,
  changeOrderFor: null,
  bundleWith: null,
  linesRead: false,
  linesNote: null,
  gone: false,
  lines: [],
  clientUrl: null,
  jobId: null,
  ...over,
});
const list = (over: Partial<EstimateProposals> = {}): EstimateProposals => ({ items: [item()], total: 1, error: null, updating: true, ...over });
const render = (l: EstimateProposals) => renderToStaticMarkup(<ServiceMinderProposals list={l} staff today="2026-12-08" />);

describe('ServiceMinderProposals', () => {
  it('shows nothing before Koala has read a proposal (before ServiceMinder is connected)', () => {
    expect(render(list({ items: [], total: 0, updating: false }))).toBe('');
  });

  it('a total not read yet is being read while an update reads ServiceMinder', () => {
    expect(render(list())).toContain('Total being read');
  });

  it('while no update reads ServiceMinder: "Total not known", and the list says it is what Koala last read', () => {
    const html = render(list({ updating: false }));
    expect(html).toContain('Total not known');
    expect(html).not.toMatch(/being read/i);
    expect(html).toContain('What Koala last read from ServiceMinder. Automatic updates are not running, so it is not kept up to date.');
  });
});
