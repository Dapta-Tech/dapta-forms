'use client';

import { createContext, useContext } from 'react';

/**
 * How a card of the chat brings a form into sight, on the screen it speaks of
 * (a step's key or `PREVIEW_COVER_KEY`; null: wherever the preview starts). The
 * home provides it: beside the chat on a desktop, the Preview tab on a phone.
 * Null where there is no preview to open, and the cards then offer none.
 */
export interface FormOpener {
  open: (formId: string, stepKey: string | null) => void;
  /** The form the preview holds, for a card that does not say which one it is about. */
  activeFormId: string | null;
}

export const DaptiFormOpener = createContext<FormOpener | null>(null);

export const useFormOpener = () => useContext(DaptiFormOpener);
