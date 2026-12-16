// The status line under the military panels: the server's sentence, errors announced assertively,
// successes politely, and the tone written out so it never rests on colour alone.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import { axe } from '../../test/axe';
import { ActionStatusLine } from './ActionStatusLine';

describe('ActionStatusLine', () => {
  it('keeps an empty polite live region when there is nothing to say', () => {
    render(<ActionStatusLine status={null} onDismiss={vi.fn()} />);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('announces an error assertively, labelled as an error', () => {
    render(<ActionStatusLine status={{ tone: 'error', message: 'That base is inactive.' }} onDismiss={vi.fn()} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Error: That base is inactive.');
  });

  it('announces a success politely, as the server worded it', () => {
    render(<ActionStatusLine status={{ tone: 'success', message: 'Tank #2 is activated.' }} onDismiss={vi.fn()} />);
    expect(screen.getByRole('status')).toHaveTextContent('Tank #2 is activated.');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('labels a notice as a note', () => {
    render(<ActionStatusLine status={{ tone: 'notice', message: 'Already active.' }} onDismiss={vi.fn()} />);
    expect(screen.getByRole('status')).toHaveTextContent('Note: Already active.');
  });

  it('can be dismissed', async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();
    render(<ActionStatusLine status={{ tone: 'success', message: 'Done.' }} onDismiss={onDismiss} />);
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismiss).toHaveBeenCalled();
  });

  it('has no WCAG A/AA accessibility violations', async () => {
    const { container } = render(
      <ActionStatusLine status={{ tone: 'error', message: 'Refused.' }} onDismiss={vi.fn()} />,
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});
