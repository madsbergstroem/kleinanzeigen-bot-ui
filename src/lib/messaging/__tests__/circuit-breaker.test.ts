import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';
import {
  pollAndRespond,
  getState,
  stopResponder,
  MAX_CONSECUTIVE_POLL_ERRORS,
} from '../responder';
import * as gateway from '../gateway';

vi.mock('../gateway', () => ({
  listConversations: vi.fn(),
  getConversation: vi.fn(),
  sendMessage: vi.fn(),
}));

describe('Responder Circuit Breaker', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ka-cb-test-'));
    fs.writeFileSync(path.join(tmpDir, '.messaging-rules.yaml'), "mode: 'review'\n", 'utf-8');
  });

  afterEach(() => {
    stopResponder(tmpDir);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    vi.clearAllMocks();
  });

  it('increments consecutiveErrors on poll error', async () => {
    vi.mocked(gateway.listConversations).mockRejectedValueOnce(new Error('Session invalid'));
    const state = getState(tmpDir);
    state.mode = 'review';
    state.running = true;

    await pollAndRespond(tmpDir);

    expect(state.consecutiveErrors).toBe(1);
    expect(state.lastError).toBe('Session invalid');
    expect(state.running).toBe(true);
  });

  it('resets consecutiveErrors on successful poll', async () => {
    const state = getState(tmpDir);
    state.mode = 'review';
    state.running = true;
    state.consecutiveErrors = 2;

    vi.mocked(gateway.listConversations).mockResolvedValueOnce({ conversations: [] } as any);

    await pollAndRespond(tmpDir);

    expect(state.consecutiveErrors).toBe(0);
    expect(state.lastError).toBeUndefined();
  });

  it('trips circuit breaker after MAX_CONSECUTIVE_POLL_ERRORS and persists mode: off', async () => {
    vi.mocked(gateway.listConversations).mockRejectedValue(new Error('Login failed'));
    const state = getState(tmpDir);
    state.mode = 'review';
    state.running = true;

    for (let i = 0; i < MAX_CONSECUTIVE_POLL_ERRORS; i++) {
      await pollAndRespond(tmpDir);
    }

    expect(state.consecutiveErrors).toBe(MAX_CONSECUTIVE_POLL_ERRORS);
    expect(state.running).toBe(false);
    expect(state.mode).toBe('off');

    const rules = fs.readFileSync(path.join(tmpDir, '.messaging-rules.yaml'), 'utf-8');
    expect(rules).toContain("mode: 'off'");
  });
});
