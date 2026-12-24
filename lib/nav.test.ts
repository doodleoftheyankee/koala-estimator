import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Role } from '@/lib/pricing';
import { activeHref, allItems, initials, isWithin, menuFor, moreItems, phoneTabs, roleHome } from './nav';

const ROLES: Role[] = ['owner', 'office', 'estimator', 'crew'];
const ROOT = join(import.meta.dirname, '..');

/** The roles a page lets in, read from its own requireRole(...) call. */
function pageRoles(href: string): Role[] {
  const file = join(ROOT, 'app', ...href.split('/').filter(Boolean), 'page.tsx');
  expect(existsSync(file), `${href} has a page at ${file}`).toBe(true);
  const call = readFileSync(file, 'utf8').match(/requireRole\(([^)]*)\)/);
  expect(call, `${href} checks the role with requireRole(...)`).not.toBeNull();
  const roles = [...call![1]!.matchAll(/'(\w+)'/g)].map((m) => m[1] as Role);
  return roles.length ? roles : ROLES; // requireRole() with no roles lets every signed-in role in
}

describe('the app menu', () => {
  it('sends each role home after signing in: a crew to its jobs, never a priced page', () => {
    expect(ROLES.map(roleHome)).toEqual(['/estimates', '/estimates', '/field', '/crew']);
    for (const role of ROLES) expect(pageRoles(roleHome(role)), role).toContain(role);
  });

  it.each(ROLES)('never offers %s a page that sends them away', (role) => {
    for (const item of allItems(menuFor(role))) {
      expect(pageRoles(item.href), `${role} → ${item.href}`).toContain(role);
    }
  });

  it('gives each page one name per role, and each name one page', () => {
    for (const role of ROLES) {
      const items = allItems(menuFor(role));
      expect(new Set(items.map((i) => i.href)).size, role).toBe(items.length);
      expect(new Set(items.map((i) => i.label)).size, role).toBe(items.length);
    }
  });

  it('uses the names people know: Learning is now Insights, Appointments is now Schedule', () => {
    const owner = allItems(menuFor('owner')).map((i) => `${i.label} ${i.href}`);
    expect(owner).toEqual([
      'Estimates /estimates',
      'Field app /field',
      'Roof lookup /field/roof',
      'Blower door /field/blower-door',
      'Jobs /jobs',
      'Crew app /crew',
      'Schedule /appointments',
      'Pricing /admin/pricing',
      'Rebate programs /admin/rebates',
      'Quote check /admin/quote-check',
      'Garage screen /admin/garage-screen',
      'Business profile /admin/business',
      'Insights /admin/learning',
      'Team /admin/team',
      'Design /design',
    ]);
    expect(allItems(menuFor('office')).map((i) => i.label)).not.toContain('Team');
    // Quote check shows costs and the quotes of the whole business: the owner's alone.
    for (const role of ROLES.filter((r) => r !== 'owner')) expect(allItems(menuFor(role)).map((i) => i.href), role).not.toContain('/admin/quote-check');
    expect(pageRoles('/admin/quote-check')).toEqual(['owner']);
    // The garage TV's page: the owner, and the office for its messages; not on an estimator's or a crew's menu.
    expect(pageRoles('/admin/garage-screen')).toEqual(['owner', 'office']);
    for (const role of ROLES) expect(allItems(menuFor(role)).some((i) => i.href === '/admin/garage-screen'), role).toBe(role === 'owner' || role === 'office');
    expect(menuFor('owner').account.map((i) => i.label)).toEqual(['Design']);
    expect(allItems(menuFor('estimator')).map((i) => `${i.label} ${i.href}`)).toEqual([
      'Estimates /field',
      'Roof lookup /field/roof',
      'Blower door /field/blower-door',
      'Crew app /crew',
      'All my estimates /estimates',
      'Schedule /appointments',
    ]);
    expect(allItems(menuFor('crew')).map((i) => `${i.label} ${i.href}`)).toEqual(['Jobs /crew', 'Blower door /field/blower-door']);
    for (const role of ROLES) {
      expect(allItems(menuFor(role)).map((i) => i.label)).not.toContain('Learning');
      expect(allItems(menuFor(role)).map((i) => i.label)).not.toContain('Appointments');
    }
  });

  // The owner's request (Dec 2026): a button for the crew app for everyone. Owner, office and
  // estimator get "Crew app" (next to Jobs in the sidebar, under More on a phone: no tab is pushed
  // out); a crew keeps its own "Jobs" tab, the same page.
  it('has the crew app in every role’s menu', () => {
    for (const role of ['owner', 'office', 'estimator'] as const) {
      const menu = menuFor(role);
      const item = allItems(menu).find((i) => i.href === '/crew');
      expect(item, role).toMatchObject({ label: 'Crew app', phone: 'more', group: 'work', offline: true });
      expect(item!.hint, role).toBeTruthy();
      expect(moreItems(menu).map((i) => i.href), role).toContain('/crew');
      expect(phoneTabs(menu).map((i) => i.href), role).not.toContain('/crew');
    }
    for (const role of ['owner', 'office'] as const) {
      const hrefs = menuFor(role).main.map((i) => i.href);
      expect(hrefs.indexOf('/crew'), role).toBe(hrefs.indexOf('/jobs') + 1);
    }
    expect(allItems(menuFor('crew')).find((i) => i.href === '/crew')).toMatchObject({ label: 'Jobs', phone: 'tab' });
    expect(activeHref('/crew', allItems(menuFor('estimator')))).toBe('/crew');
  });

  it('fits a phone: at most four tabs including More / Me, and nothing lost', () => {
    for (const role of ROLES) {
      const menu = menuFor(role);
      expect(phoneTabs(menu).length + 1, role).toBeLessThanOrEqual(4);
      expect(phoneTabs(menu).length, role).toBeGreaterThan(0);
      expect([...phoneTabs(menu), ...moreItems(menu)].map((i) => i.href).sort(), role).toEqual(allItems(menu).map((i) => i.href).sort());
    }
    expect(phoneTabs(menuFor('estimator')).map((i) => i.label)).toEqual(['Estimates', 'Roof lookup']);
    // Owner and office open the schedule every day: a tab, with the field app under More.
    for (const role of ['owner', 'office'] as const) {
      expect(phoneTabs(menuFor(role)).map((i) => `${i.label} ${i.href}`), role).toEqual(['Estimates /estimates', 'Jobs /jobs', 'Schedule /appointments']);
      expect(moreItems(menuFor(role)).map((i) => i.label), role).toContain('Field app');
    }
    expect(menuFor('crew').moreLabel).toBe('Me');
    expect(phoneTabs(menuFor('crew')).map((i) => i.label)).toEqual(['Jobs', 'Blower door']);
  });

  it('marks only the offline app shells (public/sw.js) as working with no signal', () => {
    const sw = readFileSync(join(ROOT, 'public', 'sw.js'), 'utf8');
    const shells = JSON.parse(sw.match(/const SHELLS = (\[[^\]]*\])/)![1]!.replace(/'/g, '"')) as string[];
    for (const role of ROLES) {
      for (const item of allItems(menuFor(role))) expect(Boolean(item.offline), `${role} ${item.href}`).toBe(shells.includes(item.href));
    }
  });

  it('crews see only their jobs: no page in their menu shows prices', () => {
    expect(allItems(menuFor('crew')).map((i) => i.href)).toEqual(['/crew', '/field/blower-door']);
    // The blower door tool never loads the pricing bundle or reads a price; the rebate amounts it
    // shows are the programs', and a crew never types the air sealing price.
    const dir = join(ROOT, 'app', 'field', 'blower-door');
    for (const f of readdirSync(dir).filter((n) => /\.tsx?$/.test(n) && !n.includes('.test.'))) {
      const src = readFileSync(join(dir, f), 'utf8');
      expect(src, f).not.toMatch(/@\/lib\/pricing|getCachedBundle|\/api\/bundle|lib\/offline\/db'|summaryPrice/);
    }
    expect(readFileSync(join(dir, 'BlowerDoorTool.tsx'), 'utf8')).toMatch(/!crew \?/);
  });
});

describe('the current page', () => {
  const owner = allItems(menuFor('owner'));
  it('picks the most specific entry', () => {
    expect(activeHref('/field/roof', owner)).toBe('/field/roof');
    expect(activeHref('/field/blower-door', owner)).toBe('/field/blower-door');
    expect(activeHref('/field', owner)).toBe('/field');
    expect(activeHref('/jobs/1b2c', owner)).toBe('/jobs');
    expect(activeHref('/admin/learning', owner)).toBe('/admin/learning');
    expect(activeHref('/design', owner)).toBe('/design');
  });
  it('is none for a page outside the menu, and never a look-alike prefix', () => {
    expect(activeHref('/crew', owner)).toBe('/crew');
    expect(activeHref('/q/abc', owner)).toBeNull();
    expect(activeHref('/jobsite', owner)).toBeNull();
    expect(isWithin('/estimates', '/estimates')).toBe(true);
    expect(isWithin('/estimatesx', '/estimates')).toBe(false);
  });
  it('maps the estimator’s two lists apart', () => {
    const est = allItems(menuFor('estimator'));
    expect(activeHref('/field', est)).toBe('/field');
    expect(activeHref('/estimates', est)).toBe('/estimates');
  });
});

describe('initials', () => {
  it('takes the first and last name', () => {
    expect(initials('Olivia Owner')).toBe('OO');
    expect(initials('  eddie  van estimator ')).toBe('EE');
    expect(initials('Cher')).toBe('C');
    expect(initials('')).toBe('?');
  });
});
