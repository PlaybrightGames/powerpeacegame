import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import { axe } from '../test/axe';
import { LinkTransferPanel } from './LinkTransferPanel';

const STOCK = [
  { resource: 'Coal', amount: 12 },
  { resource: 'Food', amount: 3 },
];

const base = {
  originLabel: 'Tier III Factory',
  targets: [{ key: 'facility:7', label: 'Research Station' }],
  selectedTarget: 'facility:7',
  onSelectTarget: () => {},
  stock: STOCK,
  resource: 'Coal',
  onResourceChange: () => {},
  amount: '5',
  onAmountChange: () => {},
  refusal: null,
  status: null,
  busy: false,
  onSend: () => {},
  onClose: () => {},
};

describe('LinkTransferPanel', () => {
  it('has no accessibility violations', async () => {
    const { container } = render(<LinkTransferPanel {...base} />);
    expect(await axe(container)).toHaveNoViolations();
  });

  it('names where the resources are coming from', () => {
    render(<LinkTransferPanel {...base} />);
    expect(screen.getByText('Send from Tier III Factory')).toBeInTheDocument();
  });

  it('shows how much is held, so the amount is not a guess', () => {
    render(<LinkTransferPanel {...base} />);
    expect(screen.getByLabelText('Amount (of 12)')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Coal (12)' })).toBeInTheDocument();
  });

  it('sends on click', async () => {
    const onSend = vi.fn();
    render(<LinkTransferPanel {...base} onSend={onSend} />);
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSend).toHaveBeenCalledOnce();
  });

  it('refuses to send while there is a refusal, and says what it is', async () => {
    const onSend = vi.fn();
    render(<LinkTransferPanel {...base} refusal="There is only 12 to send." onSend={onSend} />);
    expect(screen.getByText('There is only 12 to send.')).toBeInTheDocument();
    const send = screen.getByRole('button', { name: 'Send' });
    expect(send).toBeDisabled();
    await userEvent.click(send);
    expect(onSend).not.toHaveBeenCalled();
  });

  it('fills the amount with everything held', async () => {
    const onAmountChange = vi.fn();
    render(<LinkTransferPanel {...base} onAmountChange={onAmountChange} />);
    await userEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(onAmountChange).toHaveBeenCalledWith('12');
  });

  it('explains an empty link rather than showing a dead form', () => {
    // A link whose other members have left the board leaves nowhere to send.
    render(<LinkTransferPanel {...base} targets={[]} />);
    expect(screen.getByText('Nothing in this link can receive resources from here.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
  });

  it('explains an empty hold rather than an empty dropdown', () => {
    render(<LinkTransferPanel {...base} stock={[]} resource={null} />);
    expect(screen.getByText(/either this one is empty/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  it('reports a server refusal in the error tone', () => {
    render(<LinkTransferPanel {...base} status={{ tone: 'error', message: 'Those pieces are not in the same link.' }} />);
    expect(screen.getByText('Those pieces are not in the same link.')).toBeInTheDocument();
  });

  it('says it is working while the send is in flight', () => {
    render(<LinkTransferPanel {...base} busy />);
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();
  });
});
