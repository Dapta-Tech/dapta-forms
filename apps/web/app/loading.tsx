import { RouteLoading } from '@/components/route-loading';

export default function Loading() {
  // The admin draws its own loading inside its shell (`admin/loading.tsx`):
  // before the shell is there, a list here is a page that never comes.
  return (
    <main>
      <RouteLoading
        plain={['/admin/']}
        className="mx-auto max-w-2xl px-6 py-16"
        titleClassName="mb-8 h-9 w-48 animate-pulse rounded-md bg-muted"
        rows={3}
      />
    </main>
  );
}
