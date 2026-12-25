import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { fakeBrowser } from 'wxt/testing';
import { videoNoteLocationItem } from '@/utils/storage';
import { ClipNoteOptions } from './ClipNote';

describe('the Video Notes setting', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    (fakeBrowser.commands as any).getAll = async () => [];
  });
  afterEach(() => cleanup());

  const segment = (name: string) =>
    within(screen.getByRole('group', { name: 'Video Notes' })).getByRole('button', { name });
  const pressed = (name: string) => segment(name).getAttribute('aria-pressed');

  it('is a page per video until changed', async () => {
    render(<ClipNoteOptions />);
    await waitFor(() => expect(pressed('One page per video')).toBe('true'));
    expect(pressed("Today's journal")).toBe('false');
  });

  it('saves the other place, and shows the stored one', async () => {
    await videoNoteLocationItem.setValue('journal');
    render(<ClipNoteOptions />);
    await waitFor(() => expect(pressed("Today's journal")).toBe('true'));

    fireEvent.click(segment('One page per video'));
    await waitFor(async () => expect(await videoNoteLocationItem.getValue()).toBe('videoPage'));
    expect(pressed('One page per video')).toBe('true');
  });
});
