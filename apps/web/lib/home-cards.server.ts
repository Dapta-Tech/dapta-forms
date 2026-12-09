import { cookies } from 'next/headers';
import { homeCardsCookie, parseHomeCards } from './home-cards';

/** The home's cards this person closed in this workspace, read with the page (`home-cards.ts`). */
export async function getClosedHomeCards(accountId: string): Promise<string[]> {
  return parseHomeCards((await cookies()).get(homeCardsCookie(accountId))?.value);
}
