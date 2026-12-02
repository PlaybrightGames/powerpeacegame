// Global test setup, loaded before every test file (see vite.config.ts `setupFiles`).
// - Adds jest-dom matchers (e.g. `toBeInTheDocument`) to `expect`.
// - Adds the jest-axe `toHaveNoViolations` matcher for accessibility tests.
// - Cleans up the rendered DOM after each test so tests don't leak into each other.
import '@testing-library/jest-dom'
import { afterEach, expect } from 'vitest'
import { cleanup } from '@testing-library/react'
import { toHaveNoViolations } from 'jest-axe'

expect.extend(toHaveNoViolations)

afterEach(() => {
  cleanup()
})
