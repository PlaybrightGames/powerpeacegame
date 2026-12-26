import { describe, it, expect, vi } from 'vitest';
import { peekPlacementRequest, requestPlacement, subscribePlacementRequest, takePlacementRequest } from './placeRequest';

describe('placeRequest: "Place on the board" from the Military page', () => {
  it('holds the newest request until the board takes it, once', () => {
    takePlacementRequest();
    requestPlacement(7);
    requestPlacement(9);
    expect(peekPlacementRequest()).toBe(9);
    expect(takePlacementRequest()).toBe(9);
    expect(takePlacementRequest()).toBeNull();
  });

  it('tells listeners (the shell switches to the board) until they unsubscribe', () => {
    const listener = vi.fn();
    const stop = subscribePlacementRequest(listener);
    requestPlacement(3);
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    requestPlacement(4);
    expect(listener).toHaveBeenCalledTimes(1);
    takePlacementRequest();
  });
});
