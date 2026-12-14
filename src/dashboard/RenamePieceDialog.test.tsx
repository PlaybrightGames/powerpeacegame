import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { axe } from '../test/axe';

const rpc = vi.fn();
vi.mock('../supabaseClient', () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import { RenamePieceDialog } from './RenamePieceDialog';

const base = { kind: 'facility' as 'facility' | 'unit', id: 70, typeLabel: 'Military Base #7', customName: null as string | null };

function setup(piece = base) {
  const onClose = vi.fn();
  const onSaved = vi.fn();
  render(<RenamePieceDialog {...piece} onClose={onClose} onSaved={onSaved} />);
  return { onClose, onSaved };
}

beforeEach(() => {
  rpc.mockReset();
  rpc.mockResolvedValue({ data: 'SUCCESS: renamed', error: null });
});

describe('RenamePieceDialog', () => {
  it('saves the trimmed name through rename_piece (the ownership-checked server function)', async () => {
    const { onClose, onSaved } = setup();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '  Fort Ada  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('rename_piece', { p_kind: 'facility', p_id: 70, p_name: 'Fort Ada' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSaved).toHaveBeenCalled();
  });

  it('removes a name, so the piece goes back to "Military Base #7"', async () => {
    setup({ ...base, customName: 'Fort Ada' });
    expect(screen.getByRole('dialog', { name: 'Rename Fort Ada' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove name' }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('rename_piece', { p_kind: 'facility', p_id: 70, p_name: '' }));
  });

  it('renames a unit through the same server function', async () => {
    setup({ kind: 'unit', id: 501, typeLabel: 'Tank #2', customName: null });
    expect(screen.getByRole('dialog', { name: 'Rename Tank #2' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Old Ironsides' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('rename_piece', { p_kind: 'unit', p_id: 501, p_name: 'Old Ironsides' }));
  });

  it('refuses a name over 60 characters without calling the server', () => {
    setup();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'x'.repeat(61) } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Names can be at most 60 characters.');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('shows the server\'s refusal and stays open', async () => {
    rpc.mockResolvedValue({ data: 'CRITICAL ERROR: that facility belongs to nation B.', error: null });
    const { onClose } = setup();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Mine now' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('that facility belongs to nation B.');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes on Escape', () => {
    const { onClose } = setup();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('has no WCAG A/AA accessibility violations', async () => {
    setup();
    expect(await axe(document.body)).toHaveNoViolations();
  });
});
