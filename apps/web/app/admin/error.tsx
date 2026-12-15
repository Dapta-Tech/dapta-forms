'use client';

import { CrashScreen } from '@/components/crash-screen';
import { WorkspaceReady } from '@/components/workspace-switch';

export default function AdminError() {
  return (
    <>
      <CrashScreen className="mx-auto flex max-w-md flex-col items-center gap-4 px-8 py-16 text-center" />
      {/* A workspace switch that lands on this (the new home failed to load)
          lets its overlay go now instead of holding the blur to the cap. */}
      <WorkspaceReady />
    </>
  );
}
