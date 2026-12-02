import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { axe } from '../test/axe';
import {
  MissingPanel,
  PieceCard,
  RotateControl,
  TeamColorPicker,
  TEAM_CHOICES,
} from './PieceDemoPanels';
import type { PieceFacts } from './pieceLineup';
import { nationColors } from '../styleConstants';

const piece = (over: Partial<PieceFacts> = {}): PieceFacts => ({
  key: 'City',
  label: 'City',
  category: 'settlement_types',
  assetRef: 'pieces/city',
  added: '2026-12-02',
  source: 'artist',
  teamColor: true,
  teamColorNote: 'almost the whole model',
  sharedWith: [],
  ...over,
});

describe('PieceCard', () => {
  it('names the piece, its date and its team colour', () => {
    render(<PieceCard piece={piece()} />);
    expect(screen.getByText('City')).toBeVisible();
    expect(screen.getByText(/date added: 2026-12-02/)).toBeVisible();
    expect(screen.getByText(/takes team colour — almost the whole model/)).toBeVisible();
    expect(screen.getByText('artist art')).toBeVisible();
  });

  it('says a piece takes NO team colour, which is the thing worth seeing', () => {
    render(
      <PieceCard
        piece={piece({
          teamColor: false,
          teamColorNote: 'no material in the .glb at all — cannot take any colour',
        })}
      />,
    );
    expect(screen.getByText(/no team colour — no material in the \.glb/)).toBeVisible();
  });

  it('calls out art we made ourselves so the artist knows it is outstanding', () => {
    render(<PieceCard piece={piece({ source: 'in_house' })} />);
    expect(screen.getByText(/MADE IN-HOUSE/)).toBeVisible();
    expect(screen.queryByText('artist art')).toBeNull();
  });

  it('says when a date was never recorded instead of printing a blank', () => {
    render(<PieceCard piece={piece({ added: null })} />);
    expect(screen.getByText(/date added: not recorded/)).toBeVisible();
  });

  it('names every type that shares one model', () => {
    render(<PieceCard piece={piece({ sharedWith: ['Bomber', 'ICBM'] })} />);
    expect(screen.getByText(/also drawn for: Bomber, ICBM/)).toBeVisible();
  });

  it('shows the cell fill once the model has been measured', () => {
    // The City is 128u across; at PIECE_WORLD_SCALE that is ~3.04u on a 3.00u cell — it overhangs.
    render(<PieceCard piece={piece()} authored={{ x: 128.55, z: 128.55 }} />);
    expect(screen.getByText(/OVERHANGS/)).toBeVisible();
  });

  it('omits the fill line until the model loads, rather than printing 0%', () => {
    render(<PieceCard piece={piece()} />);
    expect(screen.queryByText(/fills/)).toBeNull();
  });

  it('closes on request', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<PieceCard piece={piece()} onClose={onClose} />);
    await user.click(screen.getByRole('button', { name: 'Close details' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('has no accessibility violations', async () => {
    const { container } = render(
      <PieceCard piece={piece({ source: 'in_house' })} authored={{ x: 64, z: 64 }} onClose={vi.fn()} />,
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('TeamColorPicker', () => {
  it('offers every nation colour and reports the choice', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<TeamColorPicker value="A" onChange={onChange} />);
    const select = screen.getByLabelText('Team colour');
    expect(screen.getAllByRole('option')).toHaveLength(TEAM_CHOICES.length);
    await user.selectOptions(select, 'Q');
    expect(onChange).toHaveBeenCalledWith('Q');
  });

  it('names the colour in text, not by swatch alone', () => {
    render(<TeamColorPicker value="A" onChange={vi.fn()} />);
    expect(screen.getByRole('option', { name: `Nation A — ${nationColors.A}` })).toBeVisible();
  });

  it('has no accessibility violations', async () => {
    const { container } = render(<TeamColorPicker value="A" onChange={vi.fn()} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('RotateControl', () => {
  it('states the current facing and asks for the next quarter turn', async () => {
    const user = userEvent.setup();
    const onRotate = vi.fn();
    render(<RotateControl yawDeg={90} onRotate={onRotate} />);
    await user.click(screen.getByRole('button', { name: /Rotate 90° — now 90°/ }));
    expect(onRotate).toHaveBeenCalled();
  });

  it('has no accessibility violations', async () => {
    const { container } = render(<RotateControl yawDeg={0} onRotate={vi.fn()} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('MissingPanel', () => {
  const report = {
    none: [{ category: 'facility_types' as const, key: 'Oil Refinery' }],
    placeholder: [{ category: 'unit_types' as const, key: 'Bomber' }],
  };

  it('starts collapsed, counting what is missing', () => {
    render(<MissingPanel report={report} total={65} />);
    const toggle = screen.getByRole('button', { name: /pieces we don’t have \(2\)/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Oil Refinery')).toBeNull();
  });

  it('separates no art at all from in-house placeholders when opened', async () => {
    const user = userEvent.setup();
    render(<MissingPanel report={report} total={65} />);
    await user.click(screen.getByRole('button', { name: /pieces we don’t have/ }));
    expect(screen.getByText(/No art at all \(1\)/)).toBeVisible();
    expect(screen.getByText(/Placeholder only \(made in-house\) \(1\)/)).toBeVisible();
    expect(screen.getByText(/Oil Refinery/)).toBeVisible();
    expect(screen.getByText(/65 types in the database/)).toBeVisible();
  });

  it('says the tables could not be read rather than looking complete', async () => {
    const user = userEvent.setup();
    render(<MissingPanel report={{ none: [], placeholder: [] }} total={0} error="permission denied" />);
    await user.click(screen.getByRole('button', { name: /pieces we don’t have/ }));
    expect(screen.getByText(/could not read the type tables: permission denied/)).toBeVisible();
    expect(screen.queryByText(/No art at all/)).toBeNull();
  });

  it('has no accessibility violations, open', async () => {
    const user = userEvent.setup();
    const { container } = render(<MissingPanel report={report} total={65} />);
    await user.click(screen.getByRole('button', { name: /pieces we don’t have/ }));
    expect(await axe(container)).toHaveNoViolations();
  });
});
