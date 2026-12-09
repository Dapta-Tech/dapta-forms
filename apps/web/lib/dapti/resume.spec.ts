import { describe, expect, it } from 'vitest';
import { DAPTI_RECENT_QUESTION_MS, resumedChatMessages } from './resume';

const NOW = Date.parse('2026-12-09T15:00:00Z');

describe('a resumed conversation that ends on a question with no answer', () => {
  it('waits for a recent one: Dapti may still be running it', () => {
    const askedAt = NOW - 60_000;
    const out = resumedChatMessages([{ role: 'user', text: 'Hola', createdAt: askedAt }], { now: NOW });
    expect(out.at(-1)).toMatchObject({ role: 'assistant', status: 'still_working', lostBy: 'history', askedAt });
  });

  it('says there is no saved answer for an old one, or one with no date', () => {
    const old = resumedChatMessages([{ role: 'user', text: 'Hola', createdAt: NOW - DAPTI_RECENT_QUESTION_MS - 1 }], { now: NOW });
    expect(old.at(-1)).toMatchObject({ status: 'lost', lostBy: 'history' });
    const undated = resumedChatMessages([{ role: 'user', text: 'Hola', createdAt: null }], { now: NOW });
    expect(undated.at(-1)).toMatchObject({ status: 'lost', lostBy: 'history' });
    expect(undated.at(-1)).not.toHaveProperty('askedAt');
  });

  it('gives an answered conversation no extra message', () => {
    const out = resumedChatMessages(
      [
        { role: 'user', text: 'Hola', createdAt: NOW },
        { role: 'assistant', text: 'Hola.', createdAt: NOW, tools: [], formIds: [], documents: [], artifacts: [] },
      ],
      { now: NOW },
    );
    expect(out.map((m) => m.status)).toEqual(['done', 'done']);
  });
});
