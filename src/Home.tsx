import { Link } from 'react-router-dom';
import './App.css';

/**
 * Landing page — what a visitor sees at the site root.
 *
 * Its whole job is to get them to the login. Before this it rendered the word "Home" and nothing
 * else, so the only way into the game was to type `#/login` into the address bar by hand
 * (founder, 2026-12-03).
 *
 * The call to action is a `<Link>`, not a `<button>`: it NAVIGATES, so it belongs in the page as a
 * link — it can be opened in a new tab or middle-clicked, it shows its destination in the status
 * bar, and a screen reader announces where it goes. It is styled as a button because that is what
 * it reads as. The styling is the login page's own `.login-button`, so the two screens match.
 */
export default function Home() {
    return (
        <main className="login-container">
            <div className="login-card">
                <header className="login-header">
                    <h1>Power &amp; Peace</h1>
                </header>
                <Link className="login-button home-cta" to="/login">
                    Log in to play
                </Link>
            </div>
        </main>
    );
}
