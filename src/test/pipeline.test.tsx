// Smoke test proving the component-test pipeline works end to end:
// jsdom (fake DOM) + React Testing Library (render/query) + jest-dom (matchers).
// Real component tests will follow this shape but mock `supabaseClient`.
import { render, screen } from '@testing-library/react'
import { describe, it, expect } from 'vitest'

function Greeting({ name }: { name: string }) {
  return <p>Hello, {name}!</p>
}

describe('component-test pipeline', () => {
  it('renders a component from its props', () => {
    render(<Greeting name="Power & Peace" />)
    expect(screen.getByText('Hello, Power & Peace!')).toBeInTheDocument()
  })
})
