import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from './test/axe';

const signInWithPassword = vi.fn();
vi.mock('./supabaseClient', () => ({
  supabase: { auth: { signInWithPassword: (...a: unknown[]) => signInWithPassword(...a) } },
}));
const navigate = vi.fn();
vi.mock('react-router-dom', async (orig) => ({
  ...(await orig<typeof import('react-router-dom')>()),
  useNavigate: () => navigate,
}));

import { LoginPage } from './login';

const renderLogin = () => render(<MemoryRouter><LoginPage /></MemoryRouter>);

async function logIn(id: string, key: string) {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Player ID'), id);
  await user.type(screen.getByLabelText('Access Key'), key);
  await user.click(screen.getByRole('button'));
}

describe('LoginPage', () => {
  beforeEach(() => {
    signInWithPassword.mockReset();
    navigate.mockReset();
  });

  // Regression, 2026-12-27: player IDs are two characters (a1, b2 …) and a 3-character minimum
  // refused every one of them before it reached the server.
  it('lets a two-character player ID sign in', async () => {
    signInWithPassword.mockResolvedValue({ error: null });
    renderLogin();
    await logIn('a1', 'maple-beacon-65');
    expect(signInWithPassword).toHaveBeenCalledWith({ email: 'a1@powerpeace.org', password: 'maple-beacon-65' });
    expect(navigate).toHaveBeenCalledWith('/dashboard');
  });

  it('turns the ID into the account email, ignoring case and spaces', async () => {
    signInWithPassword.mockResolvedValue({ error: null });
    renderLogin();
    await logIn('  B2 ', 'x');
    expect(signInWithPassword).toHaveBeenCalledWith({ email: 'b2@powerpeace.org', password: 'x' });
  });

  it('has no WCAG A/AA violations', async () => {
    const { container } = renderLogin();
    expect(await axe(container)).toHaveNoViolations();
  });
});
