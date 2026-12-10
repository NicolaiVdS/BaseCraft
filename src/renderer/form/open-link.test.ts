import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModalApi } from '../shell/Modal';

const open = vi.fn(async () => {});
const shell = { contentEnabled: vi.fn(() => true), dispatch: vi.fn(async () => true) };
const blocked = vi.fn();
vi.mock('../macro/macro-shell', () => ({ currentShell: () => shell }));
vi.mock('../shell/Banners', () => ({ contentBlocked: () => blocked() }));
vi.mock('../bridge', () => ({ api: { app: { openHyperlink: (u: string) => open(u) } } }));

const { openHyperlink, followLink, linkOf } = await import('./open-link');
const modal = (answer: 'yes' | 'no') => ({ confirm: vi.fn(async () => answer) }) as unknown as ModalApi & { confirm: ReturnType<typeof vi.fn> };

describe('openHyperlink', () => {
  beforeEach(() => open.mockClear());
  it('asks the first time, then opens the same address without asking again', async () => {
    const m = modal('yes');
    expect(await openHyperlink(m, 'https://example.com/a')).toBe(true);
    expect(await openHyperlink(m, ' https://example.com/a ')).toBe(true);
    expect(m.confirm).toHaveBeenCalledTimes(1);
    expect(m.confirm).toHaveBeenCalledWith(expect.objectContaining({ messageKey: 'hyperlink.open', params: { url: 'https://example.com/a' } }));
    expect(open).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenCalledWith('https://example.com/a');
  });
  it('opens nothing when the user declines', async () => {
    expect(await openHyperlink(modal('no'), 'https://example.com/declined')).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });
  it('never asks, never opens, a file: address or any other scheme', async () => {
    const m = modal('yes');
    for (const bad of ['file:///C:/Windows/notepad.exe', 'javascript:alert(1)', 'ms-msdt:/id x', 'notepad.exe']) expect(await openHyperlink(m, bad), bad).toBe(false);
    expect(open).not.toHaveBeenCalled();
    expect(m.confirm).toHaveBeenCalledTimes(4);   // the refusal message only
    expect(m.confirm).not.toHaveBeenCalledWith(expect.objectContaining({ messageKey: 'hyperlink.open' }));
  });
});

describe('followLink', () => {
  beforeEach(() => { open.mockClear(); shell.dispatch.mockClear(); shell.contentEnabled.mockReturnValue(true); blocked.mockClear(); });
  it('does nothing while content is not enabled', async () => {
    shell.contentEnabled.mockReturnValue(false);
    expect(await followLink(modal('yes'), { address: 'https://example.com/x', sub: '' })).toBe(false);
    expect(await followLink(modal('yes'), { address: '', sub: 'Form Orders' })).toBe(false);
    expect(open).not.toHaveBeenCalled();
    expect(shell.dispatch).not.toHaveBeenCalled();
    expect(blocked).toHaveBeenCalledTimes(2);
  });
  it('opens an object of the base named by the Sub Address, a web address through the one check', async () => {
    expect(await followLink(modal('yes'), { address: '', sub: 'Report Sales' })).toBe(true);
    expect(shell.dispatch).toHaveBeenCalledWith({ type: 'open', kind: 'report', name: 'Sales', mode: 'run' });
    expect(await followLink(modal('yes'), { address: 'file:///C:/x.exe', sub: '' })).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });
  it('a label, a command button and an image have a link, a text box has none', () => {
    const c = (kind: string, props: Record<string, unknown>) => ({ kind, name: 'c', props }) as never;
    expect(linkOf(c('commandButton', { HyperlinkAddress: ' mailto:a@b.fr ' }))).toEqual({ address: 'mailto:a@b.fr', sub: '' });
    expect(linkOf(c('image', { HyperlinkSubAddress: 'Form A' }))).toEqual({ address: '', sub: 'Form A' });
    expect(linkOf(c('textBox', { HyperlinkAddress: 'https://x.fr' }))).toBeNull();
  });
});
