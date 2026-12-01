// P1-G: a face toggle re-renders only what shows the faces: the map, the dock's numbers and the
// faces list (with the Adjust plate that holds it). Never the printed report, which is made only
// for paper, and nothing paints the report's photo then. Print (and the browser's own print) puts
// the report on the page with the numbers as they are, its photo painted before the print dialog.
//
// Renders the real takeoff on the 24-face house (the e2e stand-in's) with react-dom, on a small
// stand-in DOM (no browser here), and records what rendered in each commit the way React DevTools'
// profiler does: a component whose fiber performed work, or mounted, in that commit.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const probe = vi.hoisted(() => {
  // ---- The stand-in DOM: what react-dom and these parts touch, nothing more. ----
  const HTML = 'http://www.w3.org/1999/xhtml';
  class FakeNode extends EventTarget {
    childNodes: FakeNode[] = [];
    parentNode: FakeNode | null = null;
    nodeType = 1;
    nodeName = '';
    constructor(public ownerDocument: FakeDocument | null) {
      super();
    }
    get firstChild(): FakeNode | null {
      return this.childNodes[0] ?? null;
    }
    get lastChild(): FakeNode | null {
      return this.childNodes[this.childNodes.length - 1] ?? null;
    }
    get nextSibling(): FakeNode | null {
      const s = this.parentNode?.childNodes;
      return s ? (s[s.indexOf(this) + 1] ?? null) : null;
    }
    get parentElement() {
      return this.parentNode;
    }
    appendChild<T extends FakeNode>(c: T): T {
      c.parentNode?.removeChild(c);
      this.childNodes.push(c);
      c.parentNode = this;
      return c;
    }
    insertBefore<T extends FakeNode>(c: T, before: FakeNode | null): T {
      if (!before) return this.appendChild(c);
      c.parentNode?.removeChild(c);
      this.childNodes.splice(this.childNodes.indexOf(before), 0, c);
      c.parentNode = this;
      return c;
    }
    removeChild<T extends FakeNode>(c: T): T {
      const i = this.childNodes.indexOf(c);
      if (i >= 0) this.childNodes.splice(i, 1);
      c.parentNode = null;
      return c;
    }
    contains(n: FakeNode | null): boolean {
      for (let x = n; x; x = x.parentNode) if (x === this) return true;
      return false;
    }
    get textContent(): string {
      return this.childNodes.map((c) => c.textContent).join('');
    }
    set textContent(v: string) {
      for (const c of [...this.childNodes]) this.removeChild(c);
      if (v) this.appendChild(new FakeText(this.ownerDocument, v));
    }
  }
  class FakeText extends FakeNode {
    constructor(
      doc: FakeDocument | null,
      public data: string,
    ) {
      super(doc);
      this.nodeType = 3;
      this.nodeName = '#text';
    }
    get nodeValue() {
      return this.data;
    }
    set nodeValue(v: string) {
      this.data = v;
    }
    override get textContent() {
      return this.data;
    }
    override set textContent(v: string) {
      this.data = v;
    }
  }
  class FakeElement extends FakeNode {
    attributes = new Map<string, string>();
    style: Record<string, unknown> = {
      setProperty(this: Record<string, unknown>, k: string, v: unknown) {
        this[k] = v;
      },
      removeProperty(this: Record<string, unknown>, k: string) {
        delete this[k];
      },
    };
    constructor(
      doc: FakeDocument | null,
      public tagName: string,
      public namespaceURI = HTML,
    ) {
      super(doc);
      this.nodeName = tagName.toUpperCase();
    }
    get id() {
      return this.attributes.get('id') ?? '';
    }
    setAttribute(k: string, v: unknown) {
      this.attributes.set(k, String(v));
    }
    setAttributeNS(_: string | null, k: string, v: unknown) {
      this.setAttribute(k, v);
    }
    getAttribute(k: string) {
      return this.attributes.get(k) ?? null;
    }
    hasAttribute(k: string) {
      return this.attributes.has(k);
    }
    removeAttribute(k: string) {
      this.attributes.delete(k);
    }
    removeAttributeNS(_: string | null, k: string) {
      this.attributes.delete(k);
    }
    focus() {}
    blur() {}
    scrollIntoView() {}
    getBoundingClientRect() {
      return { x: 0, y: 0, top: 0, left: 0, right: 354, bottom: 354, width: 354, height: 354 };
    }
    get clientWidth() {
      return 354;
    }
    get clientHeight() {
      return 354;
    }
    querySelector() {
      return null;
    }
    querySelectorAll() {
      return [];
    }
    /** The report's photo: decoded at once. */
    decode() {
      return Promise.resolve();
    }
  }
  class FakeCanvas extends FakeElement {
    width = 300;
    height = 150;
    getContext() {
      // Every drawing call does nothing; paintRoofMap itself is counted (below).
      return new Proxy({}, { get: (_, k) => (k === 'canvas' ? this : k === 'measureText' ? () => ({ width: 10 }) : () => undefined), set: () => true });
    }
    toDataURL() {
      return 'data:image/jpeg;base64,cGFpbnRlZA==';
    }
  }
  class FakeDocument extends FakeNode {
    documentElement: FakeElement;
    body: FakeElement;
    head: FakeElement;
    activeElement: FakeElement | null = null;
    fonts = { ready: Promise.resolve(), status: 'loaded' };
    constructor() {
      super(null);
      this.nodeType = 9;
      this.nodeName = '#document';
      this.ownerDocument = null;
      this.documentElement = this.appendChild(new FakeElement(this, 'html'));
      this.head = this.documentElement.appendChild(new FakeElement(this, 'head'));
      this.body = this.documentElement.appendChild(new FakeElement(this, 'body'));
    }
    createElement(tag: string) {
      return tag === 'canvas' ? new FakeCanvas(this, tag) : new FakeElement(this, tag);
    }
    createElementNS(ns: string, tag: string) {
      return new FakeElement(this, tag, ns);
    }
    createTextNode(text: string) {
      return new FakeText(this, text);
    }
    createComment(text: string) {
      const c = new FakeText(this, text);
      c.nodeType = 8;
      return c;
    }
    getElementById(id: string): FakeElement | null {
      const find = (n: FakeNode): FakeElement | null => {
        if (n instanceof FakeElement && n.id === id) return n;
        for (const c of n.childNodes) {
          const f = find(c);
          if (f) return f;
        }
        return null;
      };
      return find(this);
    }
  }
  /** The satellite photo: loads a moment later, once per URL. */
  class FakeImage {
    static made: string[] = [];
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    complete = false;
    naturalWidth = 0;
    private url = '';
    get src() {
      return this.url;
    }
    set src(v: string) {
      this.url = v;
      FakeImage.made.push(v);
      setTimeout(() => {
        this.complete = true;
        this.naturalWidth = 1280;
        this.onload?.();
      }, 0);
    }
    decode() {
      return Promise.resolve();
    }
  }

  const document = new FakeDocument();
  const window = Object.assign(new EventTarget(), {
    document,
    HTMLIFrameElement: class {},
    navigator: globalThis.navigator,
    location: { href: 'http://localhost/field/roof', search: '', pathname: '/field/roof' },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
    cancelAnimationFrame: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    scrollBy() {},
    scrollTo() {},
    // What the print dialog would capture: the report on <body>, and its photo.
    print: () => {
      const report = document.getElementById('roof-report');
      const find = (n: FakeNode): FakeElement | null => (n instanceof FakeElement && n.tagName === 'img' ? n : n.childNodes.map(find).find(Boolean) ?? null);
      probe.printed.push({ report: Boolean(report), photo: report ? (find(report)?.getAttribute('src') ?? null) : null, text: report?.textContent ?? '' });
    },
  });
  class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  const set = (k: string, v: unknown) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  set('window', window);
  set('document', document);
  set('HTMLIFrameElement', window.HTMLIFrameElement);
  set('Image', FakeImage);
  set('ResizeObserver', ResizeObserver);
  set('getComputedStyle', window.getComputedStyle);
  set('requestAnimationFrame', window.requestAnimationFrame);
  set('cancelAnimationFrame', window.cancelAnimationFrame);
  set('IS_REACT_ACT_ENVIRONMENT', true);

  // ---- What rendered in each commit, as React DevTools' profiler sees it. ----
  type Fiber = { tag: number; type: unknown; flags: number; child: Fiber | null; sibling: Fiber | null; alternate: Fiber | null };
  const COMPONENT = new Set([0, 1, 11, 14, 15]); // function, class, forwardRef, memo, simple memo
  const PERFORMED_WORK = 1;
  const nameOf = (t: unknown): string => {
    if (typeof t === 'function') return (t as { displayName?: string }).displayName ?? t.name;
    const o = t as { type?: unknown; render?: unknown; displayName?: string } | null;
    return o?.displayName ?? (o?.render ? nameOf(o.render) : o?.type ? nameOf(o.type) : '?');
  };
  const commits: string[][] = [];
  function walk(f: Fiber | null, out: string[]) {
    for (let c = f; c; c = c.sibling) {
      const prev = c.alternate;
      if (COMPONENT.has(c.tag) && (!prev || (c.flags & PERFORMED_WORK) === PERFORMED_WORK)) out.push(nameOf(c.type));
      // A subtree React did not touch keeps the same child: nothing in it rendered.
      if (!prev || c.child !== prev.child) walk(c.child, out);
    }
  }
  set('__REACT_DEVTOOLS_GLOBAL_HOOK__', {
    supportsFiber: true,
    isDisabled: false,
    renderers: new Map(),
    inject: () => 1,
    checkDCE() {},
    onScheduleFiberRoot() {},
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    onCommitFiberRoot(_: number, root: { current: Fiber }) {
      const out: string[] = [];
      walk(root.current.child, out);
      commits.push(out);
    },
  });
  const printed: Array<{ report: boolean; photo: string | null; text: string }> = [];
  return { commits, printed, document, FakeImage, globals: ['window', 'document', 'HTMLIFrameElement', 'Image', 'ResizeObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'IS_REACT_ACT_ENVIRONMENT', '__REACT_DEVTOOLS_GLOBAL_HOOK__'] };
});

// paintRoofMap is the report photo's paint: counted.
const paints = vi.hoisted(() => ({ count: 0 }));
vi.mock('@/lib/roof/draw', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/roof/draw')>();
  return {
    ...real,
    paintRoofMap: (...args: Parameters<typeof real.paintRoofMap>) => {
      paints.count++;
      return real.paintRoofMap(...args);
    },
  };
});

import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fixture from '@/lib/roof/__fixtures__/takeoff.json';
import { compactTakeoff, takeoffSchema, type RoofResult } from '@/lib/roof/lookup';
import { satelliteUrl } from '@/lib/roof/draw';
import { confirmHouse, showLookup } from '@/lib/offline/roofLookup';
import { HouseReadout, TakeoffBody, useTakeoff, type Takeoff } from '../RoofTakeoff';
import { menuItems } from './ShareMenu';
import { setAdjustOpen } from './adjustOpen';

/** The e2e stand-in's 24 Many Faces Ln: the Elkton answer with 24 faces. */
function manyFaces(): RoofResult {
  const answer = structuredClone(fixture) as typeof fixture & { segments: Array<{ n: number }>; faces: Array<{ n: number }> };
  answer.place.address = '24 Many Faces Ln, Newark, DE 19711, USA';
  const { segments, faces } = answer;
  answer.segments = Array.from({ length: 24 }, (_, i) => ({ ...segments[i % segments.length]!, n: i + 1 }));
  answer.faces = Array.from({ length: 24 }, (_, i) => ({ ...faces[i % faces.length]!, n: i + 1 }));
  return compactTakeoff(takeoffSchema.parse(answer));
}

const KEY = '24 Many Faces Ln, Newark, DE 19711';
let t: Takeoff | null = null;

/** The Roof lookup page's takeoff and its dock's numbers, as the page puts them together. */
function Page() {
  const takeoff = useTakeoff({ estimateId: null, areaId: null, address: KEY, job: 'attic', near: KEY });
  useEffect(() => {
    t = takeoff;
  });
  return (
    <>
      <TakeoffBody t={takeoff} mode="page" label={KEY} />
      <HouseReadout t={takeoff} />
    </>
  );
}

let root: Root;
const rendered = () => probe.commits.flat();
/** Lets loads, timers and the effects after them run. */
const settle = () => act(() => new Promise((r) => setTimeout(r, 5)));

beforeAll(async () => {
  showLookup(null, KEY, { lookupId: 'many', result: manyFaces(), reused: true, lookedUpAt: '2026-11-17T12:00:00.000Z', pin: null });
  confirmHouse(null, KEY);
  const container = probe.document.createElement('div');
  probe.document.body.appendChild(container);
  root = createRoot(container as unknown as HTMLElement);
  await act(async () => root.render(<Page />));
  await settle();
});

afterAll(() => {
  act(() => root.unmount());
  for (const k of probe.globals) delete (globalThis as Record<string, unknown>)[k];
});

beforeEach(() => {
  probe.commits.length = 0;
  paints.count = 0;
});

/** A face toggle as the map and the list make it: one more face left out (or counted again). */
const toggle = (n: number) =>
  act(async () => {
    const out = t!.choices!.excluded;
    t!.setFaces({ excluded: out.includes(n) ? out.filter((x) => x !== n) : [...out, n] });
  });
const report = () => probe.document.getElementById('roof-report');
const fire = (type: 'beforeprint' | 'afterprint') => act(() => void window.dispatchEvent(new Event(type)));

describe('a face toggle (P1-G)', () => {
  it('re-renders the map and the dock; with Adjust open, the faces list too', async () => {
    expect(t?.result?.segments).toHaveLength(24);
    await toggle(7);
    await settle();
    expect(t!.choices!.excluded).toContain(7);
    expect(rendered()).toEqual(expect.arrayContaining(['RoofMap', 'HouseReadout']));
    await act(async () => setAdjustOpen(true));
    probe.commits.length = 0;
    await toggle(7);
    await settle();
    expect(rendered()).toEqual(expect.arrayContaining(['RoofMap', 'HouseReadout', 'StructuresList']));
  });

  it('does not render the printed report, nor paint its photo; nor the house check or the source line, which show no face numbers', async () => {
    await toggle(9);
    await settle();
    await toggle(9);
    await settle();
    expect(probe.commits.length).toBeGreaterThan(0);
    expect(rendered()).not.toContain('RoofReport');
    expect(rendered()).not.toContain('ReportPaper');
    expect(rendered()).not.toContain('ConfidenceRow');
    expect(rendered()).not.toContain('SourceLine');
    expect(paints.count).toBe(0);
    expect(report()).toBeNull();
  });

  it('the satellite photo for paper is loaded once for the house, not on a toggle', async () => {
    const url = satelliteUrl(t!.result!);
    const before = probe.FakeImage.made.filter((u) => u === url).length;
    await toggle(11);
    await settle();
    expect(probe.FakeImage.made.filter((u) => u === url)).toHaveLength(before);
    expect(before).toBe(1);
    await toggle(11);
    await settle();
  });
});

describe('printing (P1-G)', () => {
  it('Print puts the report on the page with the numbers as they are, its photo painted, before the print dialog', async () => {
    const was = t!.data!.atticNote;
    await toggle(2);
    await settle();
    // How the attic floor was worked out names the faces left out: face 2 now too.
    const now = t!.data!.atticNote;
    expect(now).not.toBe(was);
    probe.printed.length = 0;
    const print = menuItems(t!.data, false, null, () => undefined).find((i) => i.label === 'Print or save PDF')!;
    await act(async () => print.run());
    await settle();
    expect(probe.printed).toHaveLength(1);
    expect(probe.printed[0]).toMatchObject({ report: true, photo: 'data:image/jpeg;base64,cGFpbnRlZA==' });
    expect(probe.printed[0]!.text).toContain(`Attic floor: ${now}`);
    expect(paints.count).toBe(1);
    // After the print it goes again.
    await fire('afterprint');
    expect(report()).toBeNull();
    await toggle(2);
    await settle();
  });

  it("the browser's own print puts it on at once, painted from the photo already loaded, and takes it off after", async () => {
    await toggle(3);
    await settle();
    await fire('beforeprint');
    expect(report()).not.toBeNull();
    expect(paints.count).toBe(1);
    // A second print of the same numbers uses the same painted photo.
    await fire('afterprint');
    await fire('beforeprint');
    expect(paints.count).toBe(1);
    await fire('afterprint');
    expect(report()).toBeNull();
    // Another toggle, another print: painted again, once.
    await toggle(3);
    await settle();
    await fire('beforeprint');
    expect(paints.count).toBe(2);
    await fire('afterprint');
  });
});
