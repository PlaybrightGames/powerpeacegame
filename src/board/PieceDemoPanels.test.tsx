import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { axe } from '../test/axe';
import {
  AboutPanel,
  FocusNav,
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
  resourceColor: null,
  sharedWith: [],
  ...over,
});

describe('PieceCard', () => {
  it('names a mine\'s resource colour in words as well as a swatch', () => {
    render(<PieceCard piece={piece({ key: 'Gold Mine', label: 'Gold Mine', resourceColor: '#FFEE55' })} />);
    expect(screen.getByText('#FFEE55')).toBeInTheDocument();
    expect(screen.getByText(/replaces the art's #FF0D00/)).toBeInTheDocument();
  });

  it('passes axe with a resource colour shown', async () => {
    const { container } = render(
      <PieceCard piece={piece({ key: 'Coal Mine', label: 'Coal Mine', resourceColor: '#444746' })} />,
    );
    expect(await axe(container)).toHaveNoViolations();
  });

  it('says nothing about a resource colour on a piece without one', () => {
    render(<PieceCard piece={piece()} />);
    expect(screen.queryByText(/resource colour/)).not.toBeInTheDocument();
  });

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

describe('FocusNav', () => {
  const nav = (over: Partial<Parameters<typeof FocusNav>[0]> = {}) => ({
    label: 'Oil Refinery',
    position: 3,
    total: 17,
    onPrev: vi.fn(),
    onNext: vi.fn(),
    onExit: vi.fn(),
    ...over,
  });

  it('names the piece and says where it sits in the lineup', () => {
    render(<FocusNav {...nav()} />);
    expect(screen.getByText('Oil Refinery')).toBeVisible();
    // Two arrows alone never say how much is left.
    expect(screen.getByText('3 of 17')).toBeVisible();
  });

  it('steps forward and back', async () => {
    const user = userEvent.setup();
    const props = nav();
    render(<FocusNav {...props} />);
    await user.click(screen.getByRole('button', { name: 'Next piece' }));
    await user.click(screen.getByRole('button', { name: 'Previous piece' }));
    expect(props.onNext).toHaveBeenCalledOnce();
    expect(props.onPrev).toHaveBeenCalledOnce();
  });

  it('gives a way back to the whole lineup', async () => {
    const user = userEvent.setup();
    const props = nav();
    render(<FocusNav {...props} />);
    await user.click(screen.getByRole('button', { name: 'Back to all pieces' }));
    expect(props.onExit).toHaveBeenCalled();
  });

  it('labels the arrows in words, since the glyphs read as punctuation', () => {
    render(<FocusNav {...nav()} />);
    // ‹ and › are what a screen reader would otherwise announce.
    expect(screen.getByRole('button', { name: 'Previous piece' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Next piece' })).toBeVisible();
  });

  it('has no accessibility violations', async () => {
    const { container } = render(<FocusNav {...nav()} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('AboutPanel', () => {
  it('folds the explanation away to a single line', () => {
    render(<AboutPanel open={false} onToggle={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'What is this?' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.queryByText(/one shared scale/)).toBeNull();
  });

  it('explains the page when opened', () => {
    render(<AboutPanel open onToggle={vi.fn()} />);
    expect(screen.getByText(/one shared scale/)).toBeVisible();
    expect(screen.getByText(/bring it to the centre/)).toBeVisible();
  });

  it('reports the toggle', async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn();
    render(<AboutPanel open onToggle={onToggle} />);
    await user.click(screen.getByRole('button', { name: 'Hide notes' }));
    expect(onToggle).toHaveBeenCalled();
  });

  it('has no accessibility violations, open', async () => {
    const { container } = render(<AboutPanel open onToggle={vi.fn()} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
