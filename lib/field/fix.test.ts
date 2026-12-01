// The estimate link "Start an estimate here" opens (P0-D): the Areas step at the area it filled.
// The plain ?e= link the service worker shell and older copies of the app use is unchanged.
import { describe, expect, it } from 'vitest';
import { estimateHref, openFromSearch } from './fix';

const id = '0b0e7d52-6c0f-4b8e-9d55-2f9f7e0c1a11';
const area = '6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b';
const params = (href: string) => new URL(href, 'https://koala.test').searchParams;

describe('estimate links', () => {
  it('a plain link is /field?e=<id>, as the field app has always written it', () => {
    expect(estimateHref(id)).toBe(`/field?e=${id}`);
    expect(openFromSearch(params(estimateHref(id)))).toBeNull();
    expect(params(estimateHref(id)).get('e')).toBe(id);
  });

  it('Start an estimate here opens the Areas step at the area it filled', () => {
    const href = estimateHref(id, { step: 'areas', areaId: area });
    expect(href).toBe(`/field?e=${id}&step=areas&area=${area}`);
    // The estimate is still found by ?e= (the service worker and the field app read only that).
    expect(params(href).get('e')).toBe(id);
    expect(openFromSearch(params(href))).toEqual({ step: 'areas', areaId: area });
  });

  it('Measure by hand on the Roof lookup page opens the Measure sheet of the Attic it made (P1-C)', () => {
    const href = estimateHref(id, { step: 'areas', areaId: area, open: 'measure' });
    expect(href).toBe(`/field?e=${id}&step=areas&area=${area}&open=measure`);
    expect(params(href).get('e')).toBe(id);
    expect(openFromSearch(params(href))).toEqual({ step: 'areas', areaId: area, open: 'measure' });
    // Only Measure, and only with an area: anything else opens the area (or the step) as before.
    expect(openFromSearch(params(`/field?e=${id}&step=areas&area=${area}&open=size`))).toEqual({ step: 'areas', areaId: area });
    expect(openFromSearch(params(`/field?e=${id}&step=areas&open=measure`))).toEqual({ step: 'areas' });
  });

  it('anything else in the link is ignored', () => {
    expect(openFromSearch(params(`/field?e=${id}&step=send`))).toBeNull();
    expect(openFromSearch(params(`/field?e=${id}&area=${area}`))).toBeNull();
    expect(openFromSearch(params(`/field?e=${id}&step=areas&area=<script>`))).toEqual({ step: 'areas' });
    expect(openFromSearch(params(`/field?e=${id}&step=areas`))).toEqual({ step: 'areas' });
  });
});
