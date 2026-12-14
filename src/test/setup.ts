// Global test setup, loaded before every test file (see vite.config.ts `setupFiles`).
// - Adds jest-dom matchers (e.g. `toBeInTheDocument`) to `expect`.
// - Adds the jest-axe `toHaveNoViolations` matcher for accessibility tests.
// - Cleans up the rendered DOM after each test so tests don't leak into each other.
import '@testing-library/jest-dom'
import { afterEach, expect } from 'vitest'
import { cleanup } from '@testing-library/react'
import { toHaveNoViolations } from 'jest-axe'

expect.extend(toHaveNoViolations)

// jsdom has no layout engine, so it leaves out Element.scrollIntoView. Every real browser has it.
// Without this, a component that scrolls something into view on mount (the contracts accountant
// does) throws an uncaught error that fails the whole test run. A do-nothing stand-in: tests
// cannot judge WHERE something scrolled to anyway — that needs a real browser.
if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = function scrollIntoView() {}
}

afterEach(() => {
  cleanup()
})
