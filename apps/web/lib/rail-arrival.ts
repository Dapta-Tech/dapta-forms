/**
 * The wizard's arrival on the Dapti home (`/admin?start=chat…`) opens straight
 * into a conversation, where the desktop rail rests collapsed
 * (`lib/rail-auto-collapse.ts`). The home only asks for that once it runs in
 * the browser, so the server's markup used to draw the rail open and the
 * person watched it fold right after they arrived.
 *
 * The proxy marks that one request with this header (one that came with the
 * request is dropped) and the layout tells the shell, which draws the rail
 * collapsed from the first paint. The home's own request takes over from its
 * hydration commit, so the rail never moves.
 */
export const RAIL_ARRIVAL_HEADER = 'x-forms-rail-arrival';

/** A load of the home that the wizard sent into the chat with Dapti. */
export function railRestsOnArrival(pathname: string, params: URLSearchParams): boolean {
  return pathname === '/admin' && params.get('start') === 'chat';
}
