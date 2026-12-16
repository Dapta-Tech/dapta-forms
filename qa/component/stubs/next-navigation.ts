/**
 * `next/navigation` for qa/component: there is no App Router in a blank page,
 * so the real hooks would throw. Components only need a router to call.
 */
const router = { replace: () => {}, push: () => {}, refresh: () => {}, back: () => {}, prefetch: () => {} };
export const useRouter = () => router;
// A spec names the page with `data-admin-home`'s `path` (see entry.tsx).
export const usePathname = () => document.documentElement.dataset.pathname ?? '/';
export const useSearchParams = () => new URLSearchParams();
export const unstable_rethrow = () => {};
