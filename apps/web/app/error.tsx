'use client';

import { BrandMark } from '@/components/brand/brand';
import { CrashScreen } from '@/components/crash-screen';

/** Root error boundary (R22: every error state has a real way out). */
export default function Error() {
  return (
    <main>
      <CrashScreen
        mark={<BrandMark className="h-8 w-auto text-muted-foreground" />}
        className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-6 text-center"
      />
    </main>
  );
}
