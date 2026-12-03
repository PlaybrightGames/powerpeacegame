import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { axe } from './test/axe';
import Home from './Home';

/** The landing page plus a stand-in for the login screen, so a click can be followed. */
const renderHome = () =>
  render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/login" element={<h1>Game Login</h1>} />
      </Routes>
    </MemoryRouter>,
  );

describe('Home', () => {
  it('offers a way to the login without typing a URL', () => {
    renderHome();
    expect(screen.getByRole('link', { name: 'Log in to play' })).toBeVisible();
  });

  // The regression: the page used to render the word "Home" and nothing clickable, so the only
  // way in was to type `#/login` into the address bar.
  it('actually goes to the login when used', async () => {
    const user = userEvent.setup();
    renderHome();
    await user.click(screen.getByRole('link', { name: 'Log in to play' }));
    expect(screen.getByRole('heading', { name: 'Game Login' })).toBeVisible();
  });

  it('points at the login route, so it can be opened in a new tab', () => {
    renderHome();
    // A <button> with an onClick could not do this; the href is the point of using a link.
    expect(screen.getByRole('link', { name: 'Log in to play' })).toHaveAttribute('href', '/login');
  });

  it('names the game, so the tab and the screen reader have something to say', () => {
    renderHome();
    expect(screen.getByRole('heading', { name: 'Power & Peace' })).toBeVisible();
  });

  it('has no accessibility violations', async () => {
    const { container } = renderHome();
    expect(await axe(container)).toHaveNoViolations();
  });
});
