import { describe, it, expect } from 'vitest';
import { classifyRpcMessage } from './rpcStatus';

describe('classifyRpcMessage', () => {
  it('treats the bare SUCCESS payload as success', () => {
    expect(classifyRpcMessage('SUCCESS')).toBe('success');
  });

  it('treats decorated SUCCESS payloads as success (the pause/restart bug)', () => {
    // Regression: "SUCCESS: Game Paused" must NOT be shown as an error.
    expect(classifyRpcMessage('SUCCESS: Game Paused')).toBe('success');
    expect(classifyRpcMessage('SUCCESS: Game Restarted')).toBe('success');
  });

  it('treats NOTICE payloads as a benign notice, not an error', () => {
    expect(classifyRpcMessage('NOTICE: Game is currently paused.')).toBe('notice');
  });

  it('treats real failures as errors', () => {
    expect(classifyRpcMessage('CRITICAL ERROR: game_state empty.')).toBe('error');
    expect(classifyRpcMessage('some unexpected message')).toBe('error');
  });

  it('treats an empty or missing payload as success (nothing to report)', () => {
    expect(classifyRpcMessage('')).toBe('success');
    expect(classifyRpcMessage(null)).toBe('success');
    expect(classifyRpcMessage(undefined)).toBe('success');
  });
});
