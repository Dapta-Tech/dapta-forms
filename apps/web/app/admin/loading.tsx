import { RouteLoading } from '@/components/route-loading';
import { daptiChatEnabled } from '@/lib/dapti/config';

export default function AdminLoading() {
  // With the chat with Dapti, the home is not a list: no rows before it.
  return (
    <RouteLoading
      plain={daptiChatEnabled() ? ['/admin'] : []}
      className="mx-auto max-w-4xl px-8 py-10"
      titleClassName="mb-6 h-9 w-56 animate-pulse rounded-md bg-muted"
      rows={4}
    />
  );
}
