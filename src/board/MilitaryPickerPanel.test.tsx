// Component tests for the military picker panel — the keyboard- and screen-reader-operable half of
// attach / load / detach / unload. Presentation only: props in, rendered result and callbacks out.
// Accessibility is asserted alongside behaviour (jest-axe).
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import { axe } from '../test/axe';
import { MilitaryPickerPanel, type MilitaryPickerPanelProps } from './MilitaryPickerPanel';

const GROUPS: MilitaryPickerPanelProps['groups'] = [
  {
    label: 'Put it down beside the carrier',
    options: [
      { key: 'place:cell:-1,1', label: 'Cell 1 — open ground' },
      { key: 'place:cell:1,-1', label: 'Cell 2 — next to Tier I Factory #4' },
    ],
  },
  { label: 'Store it in a Military Base', options: [{ key: 'store:facility:6', label: 'Military Base #1' }] },
];

function setup(props: Partial<MilitaryPickerPanelProps> = {}) {
  const merged: MilitaryPickerPanelProps = {
    title: 'Unload Cruise Missile #1 from Truck #2',
    instructions: 'Pick where it goes — from this list, or click a glowing spot on the board.',
    groups: GROUPS,
    empty: null,
    selectedKey: 'place:cell:-1,1',
    onSelect: vi.fn(),
    confirmLabel: 'Put it down',
    onConfirm: vi.fn(),
    onCancel: vi.fn(),
    status: null,
    busy: false,
    ...props,
  };
  return { ...render(<MilitaryPickerPanel {...merged} />), props: merged };
}

describe('MilitaryPickerPanel', () => {
  it('has no accessibility violations', async () => {
    const { container } = setup();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no accessibility violations when there is nothing to pick, or a refusal to show', async () => {
    const { container } = setup({
      groups: [],
      empty: 'Wait until the carrier stops moving.',
      status: { tone: 'error', message: 'That cell is not free.' },
    });
    expect(await axe(container)).toHaveNoViolations();
  });

  it('is a labelled region with a real heading naming what is being decided', () => {
    setup();
    expect(screen.getByRole('region', { name: 'Unload Cruise Missile #1 from Truck #2' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Unload Cruise Missile #1 from Truck #2' })).toBeInTheDocument();
  });

  it('lists the options as radio buttons under their headings, the chosen one checked', () => {
    setup();
    expect(screen.getByRole('group', { name: 'Put it down beside the carrier' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Store it in a Military Base' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Cell 1 — open ground' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Military Base #1' })).not.toBeChecked();
  });

  it('reports a pick by key', async () => {
    const { props } = setup();
    await userEvent.click(screen.getByRole('radio', { name: 'Military Base #1' }));
    expect(props.onSelect).toHaveBeenCalledWith('store:facility:6');
  });

  it('confirms with the chosen option’s own verb', async () => {
    const { props } = setup();
    await userEvent.click(screen.getByRole('button', { name: 'Put it down' }));
    expect(props.onConfirm).toHaveBeenCalledOnce();
  });

  it('cancels from the close button and the Cancel button alike', async () => {
    const { props } = setup();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel and close' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(props.onCancel).toHaveBeenCalledTimes(2);
  });

  it('explains an empty picker instead of showing a dead form', () => {
    setup({ groups: [], empty: 'Wait until the carrier stops moving.' });
    expect(screen.getByText('Wait until the carrier stops moving.')).toBeInTheDocument();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Put it down' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
  });

  it('cannot confirm while the call is in flight, and says it is working', async () => {
    const { props } = setup({ busy: true });
    const confirm = screen.getByRole('button', { name: 'Working…' });
    expect(confirm).toBeDisabled();
    await userEvent.click(confirm);
    expect(props.onConfirm).not.toHaveBeenCalled();
  });

  it('cannot confirm while the game is paused, and says why', () => {
    setup({ paused: true, pausedNotice: 'The game is paused.' });
    expect(screen.getByRole('button', { name: 'Put it down' })).toBeDisabled();
    expect(screen.getByText('The game is paused.')).toBeInTheDocument();
  });

  it('cannot confirm with nothing chosen', () => {
    setup({ selectedKey: null });
    expect(screen.getByRole('button', { name: 'Put it down' })).toBeDisabled();
  });

  it('shows the server’s refusal verbatim, assertively', () => {
    setup({ status: { tone: 'error', message: 'Move next to the base first — it is 3 cells away.' } });
    expect(screen.getByRole('alert')).toHaveTextContent('Move next to the base first — it is 3 cells away.');
  });

  it('announces a notice politely', () => {
    setup({ status: { tone: 'notice', message: 'That is not one of the choices.' } });
    expect(screen.getByRole('status')).toHaveTextContent('That is not one of the choices.');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

// Founder, 2026-12-16 (R2-7): a group of Troops or Space Fighters splits — how many, and where.
describe('MilitaryPickerPanel splitting a group', () => {
  const SPLIT_GROUPS: MilitaryPickerPanelProps['groups'] = [
    {
      label: 'Where the members split off go',
      options: [
        { key: 'split:cell:1,0', label: 'Cell 1 — open ground' },
        { key: 'own-cell', label: 'This cell — stacked with the group' },
      ],
    },
  ];
  const splitProps = (onChange = vi.fn()): Partial<MilitaryPickerPanelProps> => ({
    title: 'Split Troops #3 ×4',
    groups: SPLIT_GROUPS,
    selectedKey: 'split:cell:1,0',
    confirmLabel: 'Split off 2',
    count: { label: 'How many split off', value: 2, choices: [1, 2, 3], onChange },
  });

  it('asks how many split off, with the chosen count selected', () => {
    setup(splitProps());
    const select = screen.getByRole('combobox', { name: 'How many split off' });
    expect(select).toHaveValue('2');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['1', '2', '3']);
    expect(screen.getByRole('button', { name: 'Split off 2' })).toBeEnabled();
  });

  it('reports a new count as a number', async () => {
    const onChange = vi.fn();
    setup(splitProps(onChange));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'How many split off' }), '3');
    expect(onChange).toHaveBeenCalledWith(3);
  });

  it('has no accessibility violations', async () => {
    const { container } = setup(splitProps());
    expect(await axe(container)).toHaveNoViolations();
  });

  it('shows no count without options to put the members on', () => {
    setup({ ...splitProps(), groups: [], empty: 'Wait until it stops moving.' });
    expect(screen.queryByRole('combobox')).toBeNull();
  });
});
