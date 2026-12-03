import { describe, expect, it } from 'vitest';
import { MAX_QUESTION_CHARS } from './upstream';
import {
  DAPTI_MAX_QUESTION_CHARS,
  estimatedLines,
  foldsUserMessage,
  isTooLong,
  questionLength,
  showsCharCount,
} from './long-message';

describe('long messages', () => {
  it('counts the message as the server checks it, trimmed', () => {
    expect(questionLength('  hola  ')).toBe(4);
  });

  it('shows the counter from 2,000 characters and refuses past 8,000, the server\'s own limit', () => {
    expect(DAPTI_MAX_QUESTION_CHARS).toBe(MAX_QUESTION_CHARS);
    expect(showsCharCount(1999)).toBe(false);
    expect(showsCharCount(2000)).toBe(true);
    expect(isTooLong(8000)).toBe(false);
    expect(isTooLong(8001)).toBe(true);
  });

  it('folds a message past 8 lines, counting the lines a long one wraps into', () => {
    expect(foldsUserMessage('Crea un form de leads')).toBe(false);
    expect(foldsUserMessage(Array.from({ length: 8 }, (_, i) => `línea ${i}`).join('\n'))).toBe(false);
    expect(foldsUserMessage(Array.from({ length: 9 }, (_, i) => `línea ${i}`).join('\n'))).toBe(true);
    expect(foldsUserMessage('a'.repeat(5000))).toBe(true);
    expect(estimatedLines('a'.repeat(140))).toBe(2);
    expect(estimatedLines('\n\n')).toBe(3);
  });
});
