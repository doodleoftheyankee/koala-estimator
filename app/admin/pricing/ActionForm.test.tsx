// The admin forms' save status (ActionForm): beside the button when a sentence fits there, under it
// when it does not. On a 390 px phone, with a long button label ("Save rebate lines"), the status
// used to be squeezed into a strip a word or two wide beside the button (min-w-0): "Saved. ..." ran
// six lines and a refusal ten. The layout itself is checked in a real browser by the e2e flow (the
// "rebate revenue" step measures both messages at 390 px); this pins the rule the layout comes from.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ActionForm } from './ActionForm';

const html = (readOnly = false) =>
  renderToStaticMarkup(
    <ActionForm action={async () => ({ ok: true, at: 0 })} readOnly={readOnly} submitLabel="Save rebate lines">
      <input name="payer" defaultValue="Energize Delaware" />
    </ActionForm>,
  );
const classesOf = (markup: string, testId: string) => (new RegExp(`<div[^>]*data-testid="${testId}"[^>]*>`).exec(markup)?.[0].match(/class="([^"]*)"/)?.[1] ?? '').split(/\s+/);

describe('ActionForm: where the save status sits', () => {
  it('the status keeps room for a sentence (14rem, never wider than the form), so it drops under the button when there is none beside it', () => {
    const status = classesOf(html(), 'save-status');
    expect(status).toContain('min-w-[min(14rem,100%)]');
    expect(status).toContain('flex-1');
    // Never squeezed to nothing beside a long button label.
    expect(status).not.toContain('min-w-0');
    // The row lets it wrap.
    expect(html()).toMatch(/<div class="[^"]*\bflex-wrap\b[^"]*"><button/);
  });

  it('with nothing to say it takes no room: no empty line under the button', () => {
    expect(classesOf(html(), 'save-status')).toContain('empty:min-w-0');
    expect(html()).toMatch(/data-testid="save-status"[^>]*><\/div>/);
  });

  it('a form that cannot be saved shows no button and no status', () => {
    expect(html(true)).not.toContain('save-status');
    expect(html(true)).not.toContain('Save rebate lines');
  });
});
