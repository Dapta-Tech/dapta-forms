'use client';

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type TransitionEvent as ReactTransitionEvent,
} from 'react';
import { cn } from '@/lib/cn';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import {
  declineRailAutoCollapse,
  holdRailAutoCollapseForArrival,
  railAutoCollapsed,
  railAutoCollapsedOnServer,
  subscribeRailAutoCollapse,
} from '@/lib/rail-auto-collapse';
import {
  initialNavGroupOpen,
  isNavGroupActive,
  isNavItemActive,
  navGroupStorageKey,
  t,
  type AnnouncementCopy,
  type AnnouncementRailItem,
  type AnnouncementVideo,
  type FormsMessages,
  type Locale,
} from '@quill/shared';
import { AppSwitcher } from '@/components/app-switcher';
import { BrandMark, BrandWordmark } from '@/components/brand/brand';
import { DaptiGlyph } from '@/components/brand/dapti-avatar';
import { ProfileMenu } from '@/components/profile-menu';
import { ThemeToggle } from '@/components/theme-toggle';
import { WorkspaceSwitcher } from '@/components/workspace-switcher';
import { McpLogos } from '@/components/mcp-logos';
import { MOBILE_TOP_BAR_ACTIONS_ID, MOBILE_TOP_BAR_TABS_ID } from '@/components/mobile-top-bar';
import { OnboardingAccountMenu, OnboardingBack, OnboardingExit } from '@/components/onboarding-bar';
import { AnchoredMenu } from '@/components/ui/anchored-menu';
import { IntegrationLogos } from '@/components/integration-logos';
import {
  announcementShownThisSession,
  captureAnnouncementClicked,
  captureAnnouncementSeen,
  isAnnouncementFollowed,
  markAnnouncementFollowed,
  markAnnouncementShownThisSession,
  markAnnouncementSurface,
  reportAnnouncement,
  subscribeAnnouncements,
  takeAnnouncementSurface,
} from '@/components/announcement/announcement-client';
import { AnnouncementModal } from '@/components/announcement/announcement-modal';
import { captureDaptiInfoOpened, DaptiInfoContext, type DaptiInfo } from '@/components/announcement/dapti-info';
import { ReferralShareModal, fillReferral } from '@/components/referral/referral-share-modal';
import { RaceFlag, ReferralBanner } from '@/components/referral/referral-banner';
import { ReferralDialogContext } from '@/components/referral/referral-dialog-context';
import { ReferralMoments } from '@/components/referral/referral-moments';
import type { ReferralSurface } from '@/components/referral/use-referral-copy';
import type { Workspace } from '@/lib/admin-api';
import { captureEvent } from '@/lib/product-analytics';
import { markQuiet, SCRIPT_HOME_PATH, scriptArrival, scriptLeads, scriptOnScreen, subscribeScripts } from '@/lib/dapti/script';
import { daptiTurnHolds } from '@/lib/dapti/turn-activity';
import { focusTargetOf } from '@/lib/focus-target';
import type { OnboardingMenuHold } from '@/lib/onboarding-quiet';
import { IS_DAPTA_BRAND } from '@/lib/product-name';
import { PLATFORM_URL, suiteHref } from '@/lib/suite';
import type { ThemePref } from '@/lib/theme';

type ChromeMessages = FormsMessages['admin']['chrome'];

/** Design-parity admin shell — a direct port of Dapta Calendars' AppShell so the
 *  two products read as one family: a flush 240px sidebar (bg-popover, right
 *  border, never a floating card), a flat icon+label nav, a bottom user footer,
 *  a desktop collapse rail (cookie-persisted, no FOUC), and a <768px off-canvas
 *  drawer with a hamburger top bar. Tokens only; R22 press/hover; R27/R28. */

type IconName =
  | 'home'
  | 'dapti'
  | 'forms'
  | 'submissions'
  | 'analytics'
  | 'integrations'
  | 'mcp'
  | 'tools'
  | 'docs'
  | 'agents'
  | 'playbooks'
  | 'productHunt'
  | 'more'
  | 'help';

interface NavItem {
  key: keyof ChromeMessages['nav'];
  /** The catalog entry its label comes from, when not `key` (see `DAPTI_HOME`). */
  labelKey?: keyof ChromeMessages['nav'];
  href: string;
  icon: IconName;
  /** Active when the path matches any of these (prefix) in addition to href. */
  match?: string[];
  /** Leaves the app: plain anchor in a new tab, never `aria-current`. */
  external?: true;
  /**
   * The href comes from the localized catalog instead of `href` (the docs
   * site has one page per language). `NavLinks` resolves it from `docsHref`.
   */
  localizedHref?: 'docsHref';
  /**
   * Set apart from the rest of the list: a green-tinted row that reads as an
   * invitation, not just a page. Only "Connect your agent" uses it.
   */
  prominent?: true;
}

/**
 * A parent row with no page of its own: a button that opens onto its
 * `children`, indented under it in the open rail and the drawer, and as a
 * flyout beside the icon on the 64px rail. It is marked while one of its
 * children is the page you are on (`isNavGroupActive`), and opens by itself
 * there so the highlighted link is never hidden. Whether it is open is kept
 * per browser in localStorage (`navGroupStorageKey`), closed by default.
 */
interface NavGroup {
  key: keyof ChromeMessages['nav'];
  icon: IconName;
  children: NavItem[];
}

type NavEntry = NavItem | NavGroup;

const isNavGroup = (entry: NavEntry): entry is NavGroup => 'children' in entry;

/** dForms' review page on Product Hunt, the rail's review row's one destination. */
export const PRODUCT_HUNT_REVIEW_URL = 'https://www.producthunt.com/products/dforms/reviews/new';

// Forms information architecture, kept short: Home, Forms, Submissions,
// Analytics, Integrations and "Connect your agent" in sight, everything else
// under More, and the referral entry and Help (`HELP`) at the foot of the rail.
// Submissions, Analytics and Integrations are per-form surfaces reached through
// a form picker at their global route. Everything about the ACCOUNT (workspaces, brand kit,
// notifications, public page) lives behind the profile button at the bottom of
// the rail, under /admin/account, the same place Dapta's admin panel keeps it,
// so no rail item is active on those pages.
//
// What dForms talks to is never folded into a group: a person who does not read
// "Integrations" and "Connect your agent" does not learn that dForms connects
// to their CRM, to Claude or to ChatGPT.
//
// "Connect your agent" is the guide that connects an AI app to the dForms MCP
// server (served by the API at `/mcp`) with the person's account. It is
// prominent: a green-tinted row whose icon is the rotating Claude and ChatGPT
// logos (`McpLogos`) and that breathes a soft glow until you are on it. Keyed
// `developers` and under `/admin/developers` because skill zips already handed
// out those addresses.
//
// "More", a group (see `NavGroup`), holds what is not everyday work:
//  - "Playbooks": the free guides every person can read (/admin/playbooks). It
//    carries the "New" badge while the person has playbooks published after
//    their last visit to the gallery and never opened (`newCount` of
//    `GET /v1/me/playbooks`, read by the layout), until they open the gallery.
//    More carries it for it while its list is closed.
//  - "Sales AI Agents", only on a deployment that has a platform: the door to
//    the wider platform, with the external-link affordance so it is never
//    mistaken for a page of this app. Same open-core gate as the app-switcher's
//    first row: with NEXT_PUBLIC_PLATFORM_URL unset a fork's rail carries no
//    dead item. Same helper too, so both doors tag themselves alike
//    (`utm_source=forms`, medium = the piece of chrome clicked).
//  - The Product Hunt review row, on Dapta's own builds (`ProductHuntNavEntry`).
const NAV: NavEntry[] = [
  { key: 'home', href: '/admin', icon: 'home' },
  { key: 'forms', href: '/admin/forms', icon: 'forms' },
  { key: 'submissions', href: '/admin/submissions', icon: 'submissions' },
  { key: 'analytics', href: '/admin/analytics', icon: 'analytics' },
  { key: 'integrations', href: '/admin/integrations', icon: 'integrations' },
  {
    key: 'developers',
    href: '/admin/developers/connect',
    icon: 'mcp',
    match: ['/admin/developers/connect', '/admin/developers/keys'],
    prominent: true,
  },
  {
    key: 'more',
    icon: 'more',
    children: [
      { key: 'playbooks', href: '/admin/playbooks', icon: 'playbooks' },
      ...(PLATFORM_URL
        ? [{ key: 'agents', href: suiteHref(PLATFORM_URL, 'sidebar'), icon: 'agents', external: true } as const]
        : []),
      { key: 'productHunt', href: PRODUCT_HUNT_REVIEW_URL, icon: 'productHunt', external: true },
    ],
  },
];

/**
 * "Help", at the foot of the rail: an icon that opens a menu at every width,
 * with "Tools", what an agent can do in dForms, in plain words (under
 * `/admin/developers` because skill zips already handed out that address), and
 * "Docs", the product documentation in the reader's language (the URL lives in
 * the message catalog, see `docsHref`), external and tagged like the platform
 * door.
 */
const HELP: NavGroup = {
  key: 'help',
  icon: 'help',
  children: [
    { key: 'tools', href: '/admin/developers/tools', icon: 'tools' },
    { key: 'docs', href: '', icon: 'docs', external: true, localizedHref: 'docsHref' },
  ],
};

/**
 * The home's row where the home IS the chat with Dapti (`daptiChatEnabled`,
 * read by the layout): named "Dapti" and drawn with Dapti's mark instead of
 * a house. Same key, so its `nav-home` test id, its route (`/admin`) and
 * anything keyed by it stay as they were. A deployment without the chat (a
 * fork, or Dapti switched off) keeps "Home" and the house: there, the home is
 * the forms summary, and a row named after an assistant that is not there
 * would promise something the page does not have.
 */
const DAPTI_HOME: NavItem = { key: 'home', labelKey: 'dapti', href: '/admin', icon: 'dapti' };

/**
 * The rail's entries for this deployment: `NAV`, with the home as Dapti's when
 * the chat is on, and without the Product Hunt row where this build has none.
 */
function navEntries(dapti: boolean, productHunt: boolean): NavEntry[] {
  return NAV.map((entry) => {
    if (!isNavGroup(entry)) return dapti && entry.key === 'home' ? DAPTI_HOME : entry;
    return productHunt ? entry : { ...entry, children: entry.children.filter((c) => c.key !== 'productHunt') };
  });
}

const NAV_COLLAPSED_KEY = 'forms.nav.collapsed';

const NAV_GROUPS: NavGroup[] = NAV.filter(isNavGroup);

/**
 * Which rail groups are open, shared by the desktop rail and the drawer so
 * the two never disagree. The server cannot read localStorage, so the first
 * render opens only the group of the page you are on, and what the person
 * left the others at is applied after mount. Entering a child page opens its
 * group again; only a click on the group's row is saved.
 */
function useNavGroupsOpen(pathname: string) {
  const [open, setOpen] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(NAV_GROUPS.map((g) => [g.key, isNavGroupActive(pathname, g.children)])),
  );
  useEffect(() => {
    setOpen((prev) => {
      const next = { ...prev };
      for (const g of NAV_GROUPS) {
        let stored: string | null = null;
        try {
          stored = localStorage.getItem(navGroupStorageKey(g.key));
        } catch {
          /* storage blocked: closed unless on a child page */
        }
        next[g.key] = initialNavGroupOpen(prev[g.key] === true, stored);
      }
      return next;
    });
  }, []);
  const activeKeys = NAV_GROUPS.filter((g) => isNavGroupActive(pathname, g.children))
    .map((g) => g.key)
    .join(' ');
  useEffect(() => {
    if (!activeKeys) return;
    setOpen((prev) => {
      const next = { ...prev };
      for (const key of activeKeys.split(' ')) next[key] = true;
      return next;
    });
  }, [activeKeys]);
  const toggle = useCallback(
    (key: string) => {
      const value = !open[key];
      try {
        localStorage.setItem(navGroupStorageKey(key), value ? '1' : '0');
      } catch {
        /* storage blocked: open for this load only */
      }
      setOpen((prev) => ({ ...prev, [key]: value }));
    },
    [open],
  );
  return { open, toggle };
}

/** Hover intent for the editor's peek rail. Opening is quick: the 64px strip is
 *  a deliberate target, not somewhere a pointer crosses on its way elsewhere.
 *  Closing is slower and re-checked, so a diagonal exit towards a menu that was
 *  opened FROM the rail does not snap the rail shut mid-travel. */
const PEEK_OPEN_MS = 120;
const PEEK_CLOSE_MS = 160;

// Dapta's icon system is PrimeIcons (pi pi-*) — the same set Calendars + the
// production admin panel use. Sized at the design-system's 20px sidebar icon.
// Two exceptions, same 20px: MCP's icon is the rotating AI app logos, and
// Integrations' is the rotating marks of three services it connects (HubSpot,
// Salesforce, HighLevel), both on one clock. Integrations keeps a plain row,
// not the green tint: one invitation in the rail reads as one, and two stacked
// green rows would read as neither.
// One more, same 20px: the home's row, where the home is the chat with Dapti,
// is drawn with Dapti's own line mark (`DaptiGlyph`), on the rail icons' 24px
// grid and 2px stroke, in `currentColor` like them.
type AnimatedIcon = 'mcp' | 'integrations';
const ANIMATED_ICONS: ReadonlySet<IconName> = new Set<AnimatedIcon>(['mcp', 'integrations']);

const PI_BY_NAME: Record<Exclude<IconName, AnimatedIcon | 'dapti' | 'productHunt'>, string> = {
  home: 'pi-home',
  forms: 'pi-file-edit',
  submissions: 'pi-inbox',
  analytics: 'pi-chart-bar',
  more: 'pi-ellipsis-h',
  tools: 'pi-sparkles',
  docs: 'pi-book',
  agents: 'pi-bot',
  playbooks: 'pi-book-check',
  help: 'pi-question-circle',
};

function Icon({
  name,
  className,
  paused,
  size = 20,
}: {
  name: IconName;
  className?: string;
  paused?: boolean;
  /** 20px in the rail; a group's flyout lists its links at 14px. */
  size?: number;
}) {
  if (name === 'mcp') return <McpLogos size={size} paused={paused} />;
  if (name === 'integrations') return <IntegrationLogos size={size} paused={paused} />;
  if (name === 'productHunt') return <ProductHuntMark size={size} />;
  if (name === 'dapti') return <DaptiGlyph size={size} className={`shrink-0${className ? ` ${className}` : ''}`} />;
  return (
    <i
      aria-hidden
      className={`pi ${PI_BY_NAME[name]}${className ? ` ${className}` : ''}`}
      style={{ fontSize: size }}
    />
  );
}

/**
 * The look of one rail row: the page you are on, or any other.
 */
function navRowClass(collapsed: boolean, state: 'active' | 'idle') {
  return [
    'relative flex items-center gap-3 rounded-md text-sm transition-colors active:scale-[0.99]',
    collapsed ? 'mx-auto h-11 w-11 justify-center gap-0 px-0' : `min-h-[44px] w-full px-3 py-2.5 text-left`,
    state === 'active'
      ? 'bg-muted font-medium text-foreground'
      : 'text-muted-foreground hover:bg-muted hover:text-foreground',
    // The `bg-muted` wash alone cannot mark "you are here": on paper it
    // is 1.18:1 against the card behind it, well under the 3:1 WCAG
    // 1.4.11 asks of a state indicator, and a grey chip on white can
    // never reach it. The wash still does the scanning work; this 2px
    // accent bar does the identifying, at 3.3:1 on light and 14:1 on
    // dark. Two signals, so neither has to carry the whole job.
    state === 'active' &&
      'before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded-full before:bg-primary-edge before:content-[""]',
  ]
    .filter(Boolean)
    .join(' ');
}

/** Whether the clock reached `at` (epoch ms) while this is mounted; null never does. */
function useReached(at: number | null): boolean {
  const [reached, setReached] = useState<number | null>(null);
  useEffect(() => {
    if (at === null) return;
    const timer = setTimeout(() => setReached(at), Math.max(0, at - Date.now()));
    return () => clearTimeout(timer);
  }, [at]);
  return at !== null && reached === at;
}

/** Whether the viewport is at least `px` wide, read after mount (false on the server). */
function useMinWidth(px: number): boolean {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    let query: MediaQueryList;
    try {
      query = window.matchMedia(`(min-width: ${px}px)`);
    } catch {
      return;
    }
    const sync = () => setWide(query.matches);
    sync();
    query.addEventListener?.('change', sync);
    return () => query.removeEventListener?.('change', sync);
  }, [px]);
  return wide;
}

/**
 * The "New" mark a rail item carries: while an announcement points at it, or,
 * on Playbooks, while the person has playbooks they have not seen.
 */
interface NavBadge {
  /** The visible pill: "New". */
  label: string;
  /** Read after the item's name: ", new", so the link is "Integrations, new". */
  sr: string;
  /**
   * Pop once when it appears (a short swell with a green halo, see
   * `.nav-badge-pop`), then hold still. Still with reduced motion.
   */
  pulse?: boolean;
}

/**
 * The icon, with the badge's dot when the rail is collapsed to 64px: there is
 * no room for the pill there, and the dot sits on the icon's corner without
 * moving it. Without a badge the icon is returned exactly as before.
 */
function BadgedIcon({ badge, collapsed, children }: { badge?: NavBadge | null; collapsed: boolean; children: ReactNode }) {
  if (!badge || !collapsed) return <>{children}</>;
  return (
    <span className="relative inline-flex">
      {children}
      <span
        aria-hidden
        data-testid="nav-badge-dot"
        className={`absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-signal ring-2 ring-sidebar${badge.pulse ? ' nav-badge-pop' : ''}`}
      />
    </span>
  );
}

/**
 * The pill after the label in the open rail and the drawer, and the words a
 * screen reader hears in either state. The pill itself is hidden from the
 * accessibility tree so "new" is announced once, in lower case, as part of the
 * name.
 */
function BadgeTail({ badge, collapsed }: { badge?: NavBadge | null; collapsed: boolean }) {
  if (!badge) return null;
  return (
    <>
      {!collapsed ? (
        <span
          aria-hidden
          data-testid="nav-badge"
          className={`ml-auto shrink-0 rounded-full bg-signal/15 px-2 py-0.5 text-2xs font-semibold leading-4 text-signal-ink${
            badge.pulse ? ' nav-badge-pop' : ''
          }`}
        >
          {badge.label}
        </span>
      ) : null}
      <span className="sr-only">{badge.sr}</span>
    </>
  );
}

/**
 * A rail link whose icon is a set of rotating logos ("Connect your agent",
 * "Integrations"). The logos hold still while the pointer is on the row, so
 * the mark someone is looking at does not change under them (see
 * `useLogoRotation`).
 */
function LogosLink({
  icon,
  href,
  label,
  collapsed,
  active,
  testId,
  prominent,
  className,
  onNavigate,
  badge,
}: {
  icon: IconName;
  href: string;
  label: string;
  collapsed: boolean;
  active: boolean;
  testId: string;
  prominent?: true;
  className: string;
  onNavigate?: () => void;
  badge?: NavBadge | null;
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <Link
      href={href}
      onClick={onNavigate}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      title={collapsed ? `${label}${badge ? badge.sr : ''}` : undefined}
      aria-current={active ? 'page' : undefined}
      data-testid={testId}
      data-prominent={prominent || undefined}
      data-badge={badge ? 'new' : undefined}
      className={className}
    >
      <BadgedIcon badge={badge} collapsed={collapsed}>
        <Icon name={icon} paused={hovered} />
      </BadgedIcon>
      <span className={collapsed ? 'sr-only' : ''}>{label}</span>
      <BadgeTail badge={badge} collapsed={collapsed} />
    </Link>
  );
}

/** What every row of the rail needs, the list's and the foot's alike. */
interface RailProps {
  nav: ChromeMessages['nav'];
  /** The localized documentation URL, already UTM-tagged by the caller. */
  docsHref: string;
  /** "(opens in a new tab)" — read out after an external item's label. */
  newTab: string;
  onNavigate?: () => void;
  /** The item an announcement marks "New", or null. */
  badgeItem?: AnnouncementRailItem | null;
  /** Mark Playbooks "New": the person has playbooks they have not seen. */
  playbooksBadge?: boolean;
  badge: NavBadge;
  /** The Product Hunt review row's copy, or null when this build has none (forks). */
  productHunt: ChromeMessages['productHunt'] | null;
}

/** How a rail item resolves on this page: its address, whether you are on it, its "New", its click. */
function railItems(
  pathname: string,
  { nav, docsHref, onNavigate, badgeItem = null, playbooksBadge = false, badge, productHunt }: RailProps,
) {
  const hrefOf = (item: NavItem) => (item.localizedHref ? docsHref : item.href);
  const announcedKey = (key: NavItem['key']) => badgeItem !== null && key === badgeItem;
  const badgeFor = (key: NavItem['key']): NavBadge | null =>
    announcedKey(key) ? badge : playbooksBadge && key === 'playbooks' ? { ...badge, pulse: true } : null;
  // A click on the announcement's item is how the visit gets filed as the rail's.
  const navigateFor = (key: NavItem['key']) =>
    announcedKey(key)
      ? () => {
          markAnnouncementSurface('rail');
          onNavigate?.();
        }
      : onNavigate;
  // An external item is never "here": its href is another origin, so the
  // prefix rule could not match anyway, but the intent should not depend
  // on that accident.
  const activeOf = (item: NavItem) => !item.external && isNavItemActive(pathname, hrefOf(item), item.match);
  /** What a group's row and its flyout say about its children. */
  const groupOf = (group: NavGroup) => ({
    group,
    label: nav[group.key],
    active: group.children.some(activeOf),
    // The first child's "New" stands for the group while its links are out of sight.
    badge: group.children.map((c) => badgeFor(c.key)).find((b) => b !== null) ?? null,
    flyoutItems: group.children.map((child): FlyoutItem => {
      const item = {
        key: child.key,
        href: hrefOf(child),
        label: nav[child.key],
        icon: child.icon,
        external: child.external === true,
        active: activeOf(child),
        badge: badgeFor(child.key),
        onNavigate: navigateFor(child.key),
      };
      if (child.key !== 'productHunt' || !productHunt) return item;
      return {
        ...item,
        testId: 'nav-product-hunt',
        title: productHunt.title,
        onNavigate: () => {
          captureEvent('product_hunt_review_clicked', { collapsed: true });
          onNavigate?.();
        },
      };
    }),
  });
  return { hrefOf, badgeFor, navigateFor, activeOf, groupOf };
}

function NavLinks({
  collapsed,
  groupsOpen,
  onToggleGroup,
  dapti = false,
  ...rail
}: RailProps & {
  collapsed: boolean;
  /** Which groups are open in the open rail and the drawer (`useNavGroupsOpen`). */
  groupsOpen: Record<string, boolean>;
  onToggleGroup: (key: string) => void;
  /** The home is the chat with Dapti: its row reads "Dapti" with Dapti's mark (`DAPTI_HOME`). */
  dapti?: boolean;
}) {
  const { nav, newTab, onNavigate, productHunt } = rail;
  const { hrefOf, badgeFor, navigateFor, activeOf, groupOf } = railItems(usePathname(), rail);

  /** One rail link, as a row of the open or collapsed rail (or of an open group). */
  const renderLink = (item: NavItem, rowCollapsed: boolean) => {
    if (item.key === 'productHunt') {
      return productHunt ? (
        <ProductHuntNavEntry m={productHunt} label={nav.productHunt} newTab={newTab} onNavigate={onNavigate} />
      ) : null;
    }
    const href = hrefOf(item);
    const label = nav[item.labelKey ?? item.key];
    const itemBadge = badgeFor(item.key);
    const navigate = navigateFor(item.key);
    const active = activeOf(item);
    const className = [
      navRowClass(rowCollapsed, active ? 'active' : 'idle'),
      item.prominent &&
        (active
          ? 'bg-signal/15 ring-1 ring-inset ring-signal/50'
          : 'rail-pulse bg-signal/[0.08] font-medium text-foreground ring-1 ring-inset ring-signal/30 hover:bg-signal/15'),
    ]
      .filter(Boolean)
      .join(' ');
    // Label stays in the a11y tree when collapsed (sr-only) so the
    // icon-only link keeps a discernible name (WCAG 4.1.2).
    const body = (
      <>
        <BadgedIcon badge={itemBadge} collapsed={rowCollapsed}>
          <Icon name={item.icon} />
        </BadgedIcon>
        <span className={rowCollapsed ? 'sr-only' : ''}>{label}</span>
      </>
    );
    if (ANIMATED_ICONS.has(item.icon) && !item.external) {
      return (
        <LogosLink
          icon={item.icon}
          href={href}
          label={label}
          collapsed={rowCollapsed}
          active={active}
          testId={`nav-${item.key}`}
          prominent={item.prominent}
          className={className}
          onNavigate={navigate}
          badge={itemBadge}
        />
      );
    }
    if (item.external) {
      return (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={onNavigate}
          title={rowCollapsed ? label : undefined}
          data-testid={`nav-${item.key}`}
          className={className}
        >
          {body}
          {/* The same trailing arrow the app-switcher rows carry, so
              "leaves the app" reads the same wherever it appears. Hidden
              on the 64px rail, where the 44px tile is the icon alone. */}
          {!rowCollapsed ? (
            <i aria-hidden className="pi pi-external-link ml-auto text-muted-foreground" style={{ fontSize: 13 }} />
          ) : null}
          <span className="sr-only"> {newTab}</span>
        </a>
      );
    }
    return (
      <Link
        href={href}
        onClick={navigate}
        title={rowCollapsed ? `${label}${itemBadge ? itemBadge.sr : ''}` : undefined}
        aria-current={active ? 'page' : undefined}
        data-testid={`nav-${item.key}`}
        data-badge={itemBadge ? 'new' : undefined}
        className={className}
      >
        {body}
        <BadgeTail badge={itemBadge} collapsed={rowCollapsed} />
      </Link>
    );
  };

  return (
    <ul className="flex shrink-0 flex-col gap-1">
      {navEntries(dapti, productHunt !== null).map((entry) =>
        isNavGroup(entry) ? (
          <li key={entry.key}>
            <NavGroupEntry
              {...groupOf(entry)}
              collapsed={collapsed}
              open={groupsOpen[entry.key] === true}
              onToggle={() => onToggleGroup(entry.key)}
              renderChild={(child) => renderLink(child, false)}
              newTab={newTab}
            />
          </li>
        ) : (
          <li key={entry.key}>{renderLink(entry, collapsed)}</li>
        ),
      )}
    </ul>
  );
}

/** Help at the foot of the rail (`HELP`): the icon alone, opening its menu at every width. */
function HelpMenu(rail: RailProps) {
  const { groupOf } = railItems(usePathname(), rail);
  return <NavGroupEntry {...groupOf(HELP)} collapsed iconSize={FOOT_ICON} newTab={rail.newTab} />;
}

/** One link of a group's flyout on the collapsed rail. */
interface FlyoutItem {
  key: string;
  href: string;
  label: string;
  icon: IconName;
  external: boolean;
  active: boolean;
  badge: NavBadge | null;
  onNavigate?: () => void;
  /** Its tooltip, when it says more than the label. */
  title?: string;
  /** When not `nav-{key}`. */
  testId?: string;
}

/** The theme toggle's icon size, so the two icons side by side at the foot match. */
const FOOT_ICON = 16;

/**
 * A rail group (see `NavGroup`), one button in both rail widths so focus
 * survives the editor's peek widening the rail under it.
 *
 * Open rail and drawer: a disclosure. The button toggles the indented list
 * under it (`aria-expanded` + `aria-controls`), Enter and Space for free from
 * the native button. On the 64px rail there is no room under it, so the same
 * button opens a menu beside the icon (`AnchoredMenu`, `side="right"`): focus
 * lands on its first link, the arrows walk it, Escape closes it and hands
 * focus back, and Tab leaves it for the next control in the rail, closing it
 * on the way out, so it is never a trap. Help, at the foot, is always drawn
 * this way (`collapsed`), in the open rail and the drawer too.
 *
 * Marked as the page you are on while one of its children is: the full mark
 * (wash and bar) when that child is out of sight, a quieter one (ink and
 * weight) when the open list shows the child's own mark, so exactly one bar is
 * on screen. A child's "New" shows on the group while the list is closed or
 * the rail is collapsed, and on the child itself once it is visible.
 */
function NavGroupEntry({
  group,
  label,
  collapsed,
  iconSize,
  open = false,
  onToggle,
  active,
  badge,
  renderChild,
  flyoutItems,
  newTab,
}: {
  group: NavGroup;
  label: string;
  collapsed: boolean;
  /** 20px unless set. */
  iconSize?: number;
  /** The open rail's disclosure: not needed by a group that is always a flyout. */
  open?: boolean;
  onToggle?: () => void;
  active: boolean;
  badge: NavBadge | null;
  renderChild?: (child: NavItem) => ReactNode;
  flyoutItems: FlyoutItem[];
  newTab: string;
}) {
  const id = useId();
  const listId = `${id}-list`;
  const menuId = `${id}-menu`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [flyoutOpen, setFlyoutOpen] = useState(false);
  const closeFlyout = useCallback(() => setFlyoutOpen(false), []);
  // The flyout's link under the pointer: rotating logos hold still there, as in the open rail.
  const [hovered, setHovered] = useState<string | null>(null);
  // However it closes: a link taken away under the pointer never gets its
  // pointerleave, and its logo would still be held the next time it opens.
  useEffect(() => {
    if (!flyoutOpen) setHovered(null);
  }, [flyoutOpen]);
  // The editor's peek widens the rail under an open flyout: the list takes over.
  useEffect(() => {
    if (!collapsed) setFlyoutOpen(false);
  }, [collapsed]);

  const childrenShown = !collapsed && open;
  const shownBadge = childrenShown ? null : badge;
  const state = active && !childrenShown ? 'active' : 'idle';
  const className = [
    navRowClass(collapsed, state),
    active && childrenShown && 'font-medium text-foreground',
    collapsed && flyoutOpen && state === 'idle' && 'bg-muted text-foreground',
  ]
    .filter(Boolean)
    .join(' ');

  const onMenuKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => {
      e.preventDefault();
      items[(i + items.length) % items.length]?.focus();
    };
    if (e.key === 'ArrowDown') go(at + 1);
    else if (e.key === 'ArrowUp') go(at - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(items.length - 1);
    else if (e.key === 'Tab') {
      // Back on the trigger before the browser moves focus, so Tab and
      // Shift+Tab continue from the group's place in the rail, not from the
      // end of <body> where the panel lives.
      triggerRef.current?.focus();
      setFlyoutOpen(false);
    }
  };

  // The ring is drawn inside the row: the panel clips its overflow (rounded
  // corners), and the global 2px offset would leave only its top and bottom.
  const itemClass =
    'flex min-h-[40px] w-full items-center gap-2.5 px-2.5 py-2 text-left text-sm transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:-outline-offset-2!';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={collapsed ? () => setFlyoutOpen((v) => !v) : onToggle}
        aria-expanded={collapsed ? flyoutOpen : open}
        aria-controls={collapsed ? (flyoutOpen ? menuId : undefined) : listId}
        aria-haspopup={collapsed ? 'menu' : undefined}
        title={collapsed ? `${label}${shownBadge ? shownBadge.sr : ''}` : undefined}
        data-testid={`nav-${group.key}`}
        data-active={active || undefined}
        data-badge={shownBadge ? 'new' : undefined}
        className={className}
      >
        <BadgedIcon badge={shownBadge} collapsed={collapsed}>
          <Icon name={group.icon} size={iconSize} />
        </BadgedIcon>
        <span className={collapsed ? 'sr-only' : ''}>{label}</span>
        {collapsed ? (
          <BadgeTail badge={shownBadge} collapsed />
        ) : (
          <span className="ml-auto flex shrink-0 items-center gap-2">
            <BadgeTail badge={shownBadge} collapsed={false} />
            <i
              aria-hidden
              className={`pi pi-chevron-down text-muted-foreground transition-transform ${open ? 'rotate-180' : ''}`}
              style={{ fontSize: 11 }}
            />
          </span>
        )}
      </button>
      {collapsed ? (
        <AnchoredMenu
          id={menuId}
          anchorRef={triggerRef}
          open={flyoutOpen}
          onClose={closeFlyout}
          label={label}
          side="right"
          // Wide enough for the longest label in Spanish on one line.
          width={248}
          minWidth={248}
          autoFocus
          onKeyDown={onMenuKeyDown}
          className="flex flex-col overflow-hidden py-1"
          testId={`nav-${group.key}-flyout`}
        >
          <p aria-hidden className="px-2.5 pb-1 pt-1.5 text-xs font-medium text-muted-foreground">
            {label}
          </p>
          {flyoutItems.map((item) => {
            const hover = {
              onPointerEnter: () => setHovered(item.key),
              onPointerLeave: () => setHovered(null),
            };
            const body = (
              <>
                <Icon name={item.icon} size={14} paused={hovered === item.key} className="text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
              </>
            );
            const done = () => {
              setFlyoutOpen(false);
              item.onNavigate?.();
            };
            return item.external ? (
              <a
                key={item.key}
                href={item.href}
                target="_blank"
                rel="noopener noreferrer"
                role="menuitem"
                onClick={done}
                title={item.title}
                data-testid={item.testId ?? `nav-${item.key}`}
                className={`${itemClass} text-foreground`}
              >
                {body}
                <i aria-hidden className="pi pi-external-link text-muted-foreground" style={{ fontSize: 12 }} />
                <span className="sr-only"> {newTab}</span>
              </a>
            ) : (
              <Link
                key={item.key}
                {...hover}
                href={item.href}
                role="menuitem"
                onClick={done}
                aria-current={item.active ? 'page' : undefined}
                data-testid={`nav-${item.key}`}
                data-badge={item.badge ? 'new' : undefined}
                className={`${itemClass} ${item.active ? 'bg-muted font-medium text-foreground' : 'text-foreground'}`}
              >
                {body}
                <BadgeTail badge={item.badge} collapsed={false} />
              </Link>
            );
          })}
        </AnchoredMenu>
      ) : (
        // Indented under the group's icon, on a hairline that ties the
        // children to their parent. In the DOM while closed (`hidden`), so
        // `aria-controls` always names an element.
        <ul
          id={listId}
          hidden={!open}
          data-testid={`nav-${group.key}-list`}
          className="ml-[22px] mt-1 flex flex-col gap-1 border-l border-border pl-2"
        >
          {group.children.map((child) => (
            <li key={child.key}>{renderChild?.(child)}</li>
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * The referral program's row, at the foot of the rail: a button (it opens the
 * share modal, it is not a page) with the person's progress as a pill after the
 * label. Its icon is the banner's checkered race flag, so the menu, the banner and the dialog
 * share one symbol. The pill is hidden from the accessibility tree and its
 * words are read instead, so the row's name is "Remove badge, 0 of 5
 * referrals". Collapsed to 64px, the flag alone, with the same words as its
 * tooltip.
 */
function ReferralNavEntry({
  referral,
  m,
  collapsed,
  onOpen,
}: {
  referral: ShellReferral;
  m: ChromeMessages['referral'];
  collapsed: boolean;
  onOpen?: () => void;
}) {
  const values = { count: referral.count, goal: referral.goal };
  const sr = fillReferral(m.progressSr, values);
  return (
    <button
      type="button"
      onClick={onOpen}
      title={collapsed ? `${m.nav}${sr}` : undefined}
      aria-haspopup="dialog"
      data-testid="nav-referral"
      className={navRowClass(collapsed, 'idle')}
    >
      <span aria-hidden className="inline-flex h-5 w-5 shrink-0 items-center justify-center">
        <RaceFlag className="rb-flag-icon" />
      </span>
      <span className={collapsed ? 'sr-only' : ''}>{m.nav}</span>
      {!collapsed ? (
        <span
          aria-hidden
          data-testid="nav-referral-progress"
          className="ml-auto shrink-0 rounded-full bg-signal/15 px-2 py-0.5 text-2xs font-semibold leading-4 tabular-nums text-signal-ink"
        >
          {fillReferral(m.progress, values)}
        </span>
      ) : null}
      <span className="sr-only">{sr}</span>
    </button>
  );
}

/** Product Hunt's mark in its own colours: the orange circle and the white "P". Fixed artwork. */
function ProductHuntMark({ size = 20 }: { size?: number }) {
  return (
    <svg aria-hidden viewBox="0 0 40 40" width={size} height={size} focusable="false" className="shrink-0">
      <circle cx="20" cy="20" r="20" fill="#DA552F" />
      <path
        fill="#fff"
        d="M22.667 20H17v-6h5.667a3 3 0 0 1 0 6Zm0-10H13v20h4v-6h5.667a7 7 0 1 0 0-14Z"
      />
    </svg>
  );
}

/** Five filled stars in Product Hunt orange: a rating cue, decorative. */
function ProductHuntStars() {
  return (
    <span aria-hidden="true" data-testid="nav-product-hunt-stars" className="mt-1 flex items-center gap-px">
      {[0, 1, 2, 3, 4].map((i) => (
        <svg key={i} viewBox="0 0 24 24" width="11" height="11" focusable="false" className="shrink-0">
          <path
            fill="#DA552F"
            d="M12 2.6l2.85 5.9 6.5.85-4.75 4.5 1.2 6.45L12 17.2l-5.8 3.1 1.2-6.45-4.75-4.5 6.5-.85z"
          />
        </svg>
      ))}
    </span>
  );
}

/**
 * The Product Hunt review row, in More's open list, on Dapta's own builds only
 * (a fork never links to dForms' page). External like Docs: a new tab, the
 * trailing arrow, "(opens in a new tab)" read after its name. A light Product
 * Hunt orange tint sets it apart the way "Connect your agent" is in green. It
 * reads "Like dForms?" over "Product Hunt" (in semibold), over five orange
 * stars: decoration, because the words that fit there do not say it is a
 * review, so its name and its tooltip are the full sentence. On the 64px rail
 * it is a plain link of More's flyout. Clicking records
 * `product_hunt_review_clicked`.
 */
function ProductHuntNavEntry({
  m,
  label,
  newTab,
  onNavigate,
}: {
  m: ChromeMessages['productHunt'];
  label: string;
  newTab: string;
  onNavigate?: () => void;
}) {
  return (
    <a
      href={PRODUCT_HUNT_REVIEW_URL}
      target="_blank"
      rel="noopener noreferrer"
      title={m.title}
      data-testid="nav-product-hunt"
      onClick={() => {
        captureEvent('product_hunt_review_clicked', { collapsed: false });
        onNavigate?.();
      }}
      className={[
        navRowClass(false, 'idle'),
        // Product Hunt orange (#da552f), kept light: ink letters stay ink.
        'bg-[#da552f]/[0.07] text-foreground ring-1 ring-inset ring-[#da552f]/30 hover:bg-[#da552f]/[0.13] hover:text-foreground',
      ].join(' ')}
    >
      <ProductHuntMark />
      <span aria-hidden className="flex min-w-0 flex-1 flex-col leading-tight">
        <span className="flex items-center gap-2 text-2xs font-medium text-muted-foreground">
          <span className="truncate">{m.lead}</span>
          <i className="pi pi-external-link ml-auto shrink-0" style={{ fontSize: 11 }} />
        </span>
        <span className="truncate text-[13px] font-semibold">{label}</span>
        <ProductHuntStars />
      </span>
      <span className="sr-only">
        {m.title} {newTab}
      </span>
    </a>
  );
}

/**
 * The in-app announcement the layout read for this person, the parts the rail
 * needs: which item gets "New", and the route whose visit ends it.
 */
export interface ShellAnnouncement {
  id: string;
  cta: string;
  /**
   * Whether reaching `cta` some other way than the pop-up's button completes
   * it. False for the home (`/admin`), where everyone lands: there the pop-up
   * shows like anywhere else and only its button or its close ends it.
   * Absent means true.
   */
  completesOnVisit?: boolean;
  railBadge: AnnouncementRailItem | null;
  /** Whether the badge shows (false for an announcement without one, or once its page was opened). */
  badge: boolean;
  /** Whether the pop-up is due (the person has not closed or followed it). */
  modal: boolean;
  /** The person reached the route on an earlier load: nothing to report on a visit. */
  followed: boolean;
  /** The pop-up's copy in the reader's language; null when this build has none for it. */
  copy: AnnouncementCopy | null;
  /** The pop-up's close button name. */
  closeLabel: string;
  visual: AnnouncementVideo;
  /** The pop-up's "Read the docs" link in the reader's language, or null for none. */
  docs?: { href: string; label: string; newTab: string } | null;
}

/**
 * The pop-up that introduces Dapti, for the "What is Dapti?" button in Dapti's
 * chat: always available while this deployment has Dapti, whatever the
 * announcement's dates, what the person did with it, or the new workspace's
 * quiet start, because the person asked for it.
 */
export interface ShellDaptiInfo {
  id: string;
  copy: AnnouncementCopy;
  cta: string;
  closeLabel: string;
  visual: AnnouncementVideo;
  docs: { href: string; label: string; newTab: string } | null;
  /** The button's name and tooltip. */
  label: string;
}

/** The referral program's entry, from `/v1/me.referral` while it is on. */
export interface ShellReferral {
  link: string;
  count: number;
  goal: number;
  /**
   * The top banner, while the API shows it (`referralBannerVisible`), with the
   * badge's localized label (`growth.madeWith`) for its replica of the pill.
   * Absent or null: no banner.
   */
  banner?: { badgeLabel: string } | null;
  /**
   * The person reached the goal (`/v1/me.referral.unlocked`). The live
   * moments celebrate it once, when it flips on. Absent: not unlocked.
   */
  unlocked?: boolean;
  /** The badge's localized label (`growth.madeWith`), for the dialog and the celebration. */
  badgeLabel: string;
}

export interface ShellUser {
  displayName: string | null;
  email: string | null;
}

export function AdminShell({
  user,
  messages,
  accountNav,
  initialCollapsed = false,
  railArrival = false,
  themePref = 'light',
  workspaces = [],
  currentAccountId,
  currentWorkspace: sessionWorkspace,
  staff = false,
  announcement = null,
  daptiInfo = null,
  playbooksNew = 0,
  referral = null,
  productHunt = IS_DAPTA_BRAND,
  dapti = false,
  onboardingQuiet = false,
  onboardingMenu = null,
  locale = 'en',
  children,
}: {
  user: ShellUser | null;
  /** Active-locale chrome catalog — nav + common labels + switcher. */
  messages: ChromeMessages;
  /** Labels of the account-settings entries the profile menu lists. */
  accountNav: FormsMessages['admin']['account']['nav'];
  /** Server-read cookie value → no collapse-rail FOUC on reload. */
  initialCollapsed?: boolean;
  /**
   * The wizard's arrival in the chat with Dapti (`lib/rail-arrival.ts`): the
   * rail is drawn resting collapsed from the server's markup, as the home asks
   * once it runs, so it never opens and folds as the person arrives.
   */
  railArrival?: boolean;
  /** Server-read colour-scheme choice, so the toggle's icon matches the paint. */
  themePref?: ThemePref;
  /** Every account the caller can enter. Fewer than two renders no switcher. */
  workspaces?: Workspace[];
  /** The account these pages are currently scoped to. */
  currentAccountId?: string;
  /** Staff of the deployment: the switcher's search reaches the whole estate. */
  staff?: boolean;
  /**
   * The current workspace as the session knows it, for the phone chip when
   * `workspaces` lacks it (the list failed to load and came back empty).
   */
  currentWorkspace?: { accountName: string; accessGrant: 'staff' | null };
  /** The announcement this person gets, or null (see `ShellAnnouncement`). */
  announcement?: ShellAnnouncement | null;
  /** Dapti's pop-up on demand (`ShellDaptiInfo`), or null where there is no Dapti. */
  daptiInfo?: ShellDaptiInfo | null;
  /**
   * How many playbooks are new to this person (`newCount` of
   * `GET /v1/me/playbooks`). Above zero, Playbooks carries "New" until the
   * gallery is opened. Absent (an API without the route): no badge.
   */
  playbooksNew?: number;
  /** The referral program's entry, or null while the program is off. */
  referral?: ShellReferral | null;
  /** Show the Product Hunt review row: Dapta's own builds only (the default says which). */
  productHunt?: boolean;
  /**
   * The home is the chat with Dapti on this deployment (`daptiChatEnabled`,
   * read by the layout): the rail's first row is "Dapti" with Dapti's mark.
   * Absent or false, "Home" with the house, as before.
   */
  dapti?: boolean;
  /**
   * The workspace's quiet start (`lib/onboarding-quiet.ts`): finished the
   * wizard less than 24 hours ago and has no published form yet. Read by the
   * layout. While on, nothing the dashboard shows on its own appears on any
   * page: no announcement (pop-up or "New"), no referral strip, no referral
   * toast or celebration. Absent or false, as before.
   */
  onboardingQuiet?: boolean;
  /**
   * The chat with Dapti is leading this person to their first form
   * (`onboardingMenuHold` in `lib/onboarding-quiet.ts`, read by the layout):
   * no rail, no phone menu and no drawer, on any page, and none of what
   * `onboardingQuiet` holds back. A slim bar stays (components/onboarding-bar.tsx).
   * Null or absent: the menu, as before.
   */
  onboardingMenu?: OnboardingMenuHold | null;
  /** The active language, for the bar's language choice. */
  locale?: Locale;
  children: ReactNode;
}) {
  // Tagged once for both rails (desktop and drawer), like the other suite doors.
  const docsHref = suiteHref(messages.docsHref, 'sidebar');
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // A workspace switch lands on the same path (`/admin`), so nothing else
  // closes the drawer it was made from: it stayed open over the new
  // workspace's page. Closed when the workspace changes (set during render,
  // React's pattern for state that follows a prop).
  const [drawerAccount, setDrawerAccount] = useState(currentAccountId);
  if (drawerAccount !== currentAccountId) {
    setDrawerAccount(currentAccountId);
    setDrawerOpen(false);
  }
  // No menu while the onboarding holds it. It comes back with the server's
  // next answer (the first form published), or at once when the person leaves:
  // `leftAccount` is this load's own memory of that click, until the refresh
  // it asks for lands.
  const [leftAccount, setLeftAccount] = useState<string | null>(null);
  const menuHold = onboardingMenu && leftAccount !== (currentAccountId ?? '') ? onboardingMenu : null;
  const menuHeld = menuHold !== null;
  const exitOverdue = useReached(menuHold && !menuHold.exitDue ? menuHold.exitDueAt : null);
  const loadQuiet = onboardingQuiet || onboardingMenu !== null;
  // The quiet start, as this load first saw it for this workspace. A later
  // server render of the same workspace (a refresh after the first form is
  // published from the chat) does not end it: what it lets through waits for
  // the next load, so nothing pops up or pushes the page down at that moment.
  // Another workspace (a switch) is read again from its own answer.
  const [quietStart, setQuietStart] = useState({ account: currentAccountId, quiet: loadQuiet });
  if (quietStart.account !== currentAccountId) setQuietStart({ account: currentAccountId, quiet: loadQuiet });
  const newAccountQuiet = quietStart.account === currentAccountId ? quietStart.quiet : loadQuiet;
  const navGroups = useNavGroupsOpen(pathname);
  const listedWorkspace = currentAccountId ? workspaces.find((w) => w.accountId === currentAccountId) : undefined;
  // From the list, or from the session when the list failed to load: staff in
  // a customer workspace must still see where they are.
  const currentWorkspace = listedWorkspace ?? sessionWorkspace;
  const mobileWorkspace =
    currentWorkspace && (staff || workspaces.length > 1 || currentWorkspace.accessGrant === 'staff') ? currentWorkspace : null;
  const mobileWorkspaceStaff = mobileWorkspace?.accessGrant === 'staff';
  const [referralOpen, setReferralOpen] = useState(false);
  // Where the referral dialog was opened from, for its open, copy and share events.
  const [referralSurface, setReferralSurface] = useState<ReferralSurface>('menu');
  // One door for every opener: the menu, the banner's call to action and its
  // "?", the badge switch. From the drawer, the drawer closes first: the
  // dialog belongs over the page, not over a drawer that would keep the page
  // inert under it.
  const openReferralDialog = useCallback((surface: ReferralSurface) => {
    setDrawerOpen(false);
    setReferralSurface(surface);
    setReferralOpen(true);
  }, []);
  const openReferral = () => openReferralDialog('menu');
  const drawerRef = useRef<HTMLElement>(null);
  const railRef = useRef<HTMLElement>(null);
  const [peeking, setPeeking] = useState(false);
  const peekTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // The form builder wants the widest canvas → the rail RESTS collapsed on the
  // editor route (Calendars' studio parity), without touching the saved pref.
  const studio = /^\/admin\/forms\/[^/]+\/edit/.test(pathname);
  // In the studio the rail's 64px footprint is what the layout reserves, and
  // `peeking` is the only thing that widens it: the saved preference is
  // neither read nor written on that route. Everywhere else this is exactly
  // `collapsed`, so the toggle and the cookie behave as they always have.
  //
  // `peeking` starts false and `studio` is known during SSR, so the server
  // render, the hydration render and the first paint all agree on 64px. That
  // is the same no-FOUC contract the cookie buys everywhere else.
  //
  // A page can also ask the rail to rest collapsed for a while (the home's
  // chat with Dapti in a conversation, `lib/rail-auto-collapse.ts`): the same
  // 64px, and the saved preference is neither read nor written for it. The
  // server never asks, so the first paint is still the cookie's.
  //
  // The wizard's arrival in that chat is the one load the server knows about
  // (`railArrival`): its markup and the hydration render draw the rail
  // collapsed, and the home's own request holds it from its hydration commit.
  const arrivalRests = railArrival && dapti;
  useState(() => {
    if (arrivalRests && typeof window !== 'undefined') holdRailAutoCollapseForArrival();
    return null;
  });
  const autoCollapsed = useSyncExternalStore(
    subscribeRailAutoCollapse,
    railAutoCollapsed,
    arrivalRests ? () => true : railAutoCollapsedOnServer,
  );
  const railCollapsed = studio ? !peeking : collapsed || autoCollapsed;

  // The rail's foot is pinned only where the whole menu fits above it, as
  // drawn: the rows this workspace has, the groups left open, the font. Tried
  // pinned, it stays so unless the nav then overflows (the foot would cover
  // the end of the list, "More" first). Before this runs, and in the drawer,
  // `foot-pinned` falls back to a window height (globals.css). In the builder
  // the folded rail decides for both widths, so the foot never moves while it
  // widens under the pointer.
  const footMeasure = studio && peeking ? null : `${studio}:${railCollapsed}`;
  const hasReferral = referral !== null;
  useLayoutEffect(() => {
    const aside = railRef.current;
    const nav = aside?.querySelector<HTMLElement>('[data-testid="sidebar-nav"]');
    if (!aside || !nav || footMeasure === null || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      if (!nav.querySelector('[data-testid="sidebar-foot"]')) return aside.removeAttribute('data-foot');
      // The trial pins the foot for a moment, which shortens the list's scroll
      // range: the browser clamps its position, so it is put back after.
      const top = nav.scrollTop;
      aside.setAttribute('data-foot', 'pinned');
      if (nav.scrollHeight > nav.clientHeight + 1) aside.setAttribute('data-foot', 'scroll');
      nav.scrollTop = top;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(aside);
    for (const child of nav.children) observer.observe(child);
    return () => observer.disconnect();
  }, [footMeasure, menuHeld, hasReferral]);

  // ── In-app announcement ──────────────────────────────────────────────────
  // The layout is not re-rendered on client navigation, so what it read at load
  // is followed here: reaching the announcement's route ends the badge at once,
  // and is stored against the person. The builder shows none of it, so a load
  // there reports nothing either. What this load learned lives in
  // announcement-client.ts, keyed by id.
  const annId = announcement?.id ?? null;
  const daptiInfoId = daptiInfo?.id ?? null;
  const daptiInfoLabel = daptiInfo?.label ?? null;
  const annCta = announcement?.cta ?? null;
  // An announcement whose route everyone lands on (the home) is not "on its
  // route" anywhere: a visit there neither completes it nor hides the pop-up.
  const onAnnouncementRoute =
    annCta !== null && announcement?.completesOnVisit !== false && isNavItemActive(pathname, annCta);
  const followedThisLoad = useSyncExternalStore(
    subscribeAnnouncements,
    () => (annId ? isAnnouncementFollowed(annId) : false),
    () => false,
  );
  // Followed on an earlier load too: the banner keeps the announcement alive
  // after that, and a later visit is not a new follow to report.
  const followed = followedThisLoad || !!announcement?.followed;
  useEffect(() => {
    if (!annId || followed || !onAnnouncementRoute) return;
    markAnnouncementFollowed(annId);
    reportAnnouncement(annId, 'clicked');
    captureAnnouncementClicked(annId, takeAnnouncementSurface());
  }, [annId, followed, onAnnouncementRoute]);
  const badgeItem =
    announcement && announcement.badge && !followed && !studio && !onAnnouncementRoute && !newAccountQuiet
      ? announcement.railBadge
      : null;
  // Playbooks' "New": read by the layout at load, which is not re-rendered on
  // client navigation, so opening the gallery ends it here for the rest of the
  // load (the gallery records the visit, and the next load reads zero). The
  // reader alone does not end it: "New" is about the gallery.
  const onPlaybooksGallery = pathname === '/admin/playbooks';
  const [playbooksGalleryOpened, setPlaybooksGalleryOpened] = useState(false);
  useEffect(() => {
    if (onPlaybooksGallery) setPlaybooksGalleryOpened(true);
  }, [onPlaybooksGallery]);
  const playbooksBadge = playbooksNew > 0 && !studio && !onPlaybooksGallery && !playbooksGalleryOpened;
  // Analytics counts the badge as seen only when it is really on screen: the
  // desktop rail from 768px up, or the drawer once it is opened.
  const railOnScreen = useMinWidth(768) || drawerOpen;
  useEffect(() => {
    if (!annId || !badgeItem || !railOnScreen) return;
    captureAnnouncementSeen(annId, 'rail');
  }, [annId, badgeItem, railOnScreen]);

  // The pop-up: on the first dashboard load of a browser session where it is
  // due. Never in the builder, never on the announcement's own page (there is
  // nothing left to announce), and never over another dialog or the open
  // drawer: it waits for those to close. Onboarding never gets here, it lives
  // outside /admin (see app/admin/layout.tsx).
  const [modalOpen, setModalOpen] = useState(false);
  const modalHandled = useRef<string | null>(null);
  // Dapti's onboarding script on screen in this workspace (the first form
  // being made, right after the wizard; `scriptOnScreen` in
  // `lib/dapti/script.ts`): the home, on an arrival from the wizard or while
  // the kept script runs. The arrival is read from the address, from this
  // shell's first render (the server's too): the page under it may still be
  // loading (app/admin/loading.tsx) and stores the script only once it
  // mounts. The kept script is read from the browser, so the server's render
  // (and the hydration) does not know it: a reload in the middle of it hides
  // the referral strip by CSS until then (`scriptProbeScript`).
  const search = useSearchParams()?.toString() ?? '';
  const onboardingScript = useSyncExternalStore(
    subscribeScripts,
    () => dapti && !!currentAccountId && scriptOnScreen(currentAccountId, pathname, search),
    () => dapti && pathname === SCRIPT_HOME_PATH && scriptArrival(search),
  );
  // The script is leading the person to a form: on screen, and no turn of it failed.
  const onboardingScriptLeads = useSyncExternalStore(
    subscribeScripts,
    () => dapti && !!currentAccountId && scriptLeads(currentAccountId, pathname, search),
    () => dapti && pathname === SCRIPT_HOME_PATH && scriptArrival(search),
  );
  // The class on <html> (`SCRIPT_QUIET_CLASS`) follows: on for the arrival,
  // off for another page, another workspace or a script that ended (here or
  // in another tab). Read from the store, not from the render: the
  // hydration's render does not know the kept script, and the class a reload
  // put on for it must stay.
  useEffect(() => {
    markQuiet(dapti && !!currentAccountId && scriptOnScreen(currentAccountId, pathname, search));
  }, [dapti, currentAccountId, pathname, search, onboardingScript]);
  // Nothing may interrupt the work: editors take the whole screen for it (the
  // form builder and the link page editor), and the onboarding script is the
  // person's first form being made. While either is on screen the pop-up
  // waits; the script also holds the referral strip and the toasts nobody
  // asked for (the referral moments), which come back when it ends or once
  // the person leaves the home.
  const editor = studio || /^\/admin\/account\/public-page\/[^/]+/.test(pathname);
  // A new workspace's quiet start holds all of it on every page, not only
  // while the script is on the home (`onboardingQuiet`).
  const holdInterruptions = onboardingScript || newAccountQuiet;
  const quiet = editor || holdInterruptions;
  // A link that opened one card of a page (`?focus=`, `lib/focus-target.ts`):
  // the pop-up never covers it while the person stays on that page, even once
  // the page took the mark out of its address. Another page forgets it.
  const focusHere = focusTargetOf(search) !== null;
  const [cardPage, setCardPage] = useState<string | null>(() => (focusHere ? pathname : null));
  useEffect(() => {
    setCardPage((page) => (focusHere || page === pathname ? pathname : null));
  }, [focusHere, pathname]);
  const onCard = focusHere || cardPage === pathname;
  const modalDue =
    !!announcement?.modal && !!announcement.copy && !quiet && !onCard && !onAnnouncementRoute && !followed && !drawerOpen;
  // Back or a swipe can take the page somewhere it must not be shown while it
  // is up (portalled, it would stay): it leaves with the page, unreported, and
  // does not come back on this load.
  useEffect(() => {
    if (modalOpen && !modalDue) setModalOpen(false);
  }, [modalOpen, modalDue]);
  useEffect(() => {
    if (!annId || !modalDue || modalHandled.current === annId) return;
    if (announcementShownThisSession(annId)) {
      modalHandled.current = annId;
      return;
    }
    let timer: ReturnType<typeof setTimeout>;
    const tryOpen = () => {
      // Opened on demand meanwhile (Dapti's info button): that was this
      // session's showing, so it does not open again after it.
      if (announcementShownThisSession(annId)) {
        modalHandled.current = annId;
        return;
      }
      // Another dialog, or a full-screen surface that holds the scroll (the
      // submissions sheet opened from a notification link is a dialog without
      // aria-modal): wait for it to close.
      // And Dapti answering (or just done): never over an answer being
      // written, nor right after the person sent a message.
      if (
        document.querySelector('[aria-modal="true"], [role="alertdialog"]') ||
        document.body.style.overflow === 'hidden' ||
        daptiTurnHolds()
      ) {
        timer = setTimeout(tryOpen, 1000);
        return;
      }
      modalHandled.current = annId;
      setModalOpen(true);
      if (annId === daptiInfoId) captureDaptiInfoOpened(annId, 'announcement');
    };
    // A beat after the page settles, so it arrives over a finished page.
    timer = setTimeout(tryOpen, 350);
    return () => clearTimeout(timer);
  }, [annId, modalDue, daptiInfoId]);

  // Dapti's pop-up on demand ("What is Dapti?" in the chat's header). Its own
  // dialog, apart from the announcement's: nothing it does is reported
  // against the announcement, and none of what holds the announcement back
  // (the quiet start, the onboarding script, Dapti answering) holds it: the
  // person asked. It counts as this session's showing, so the announcement
  // does not open again right after it. Focus goes back to the button.
  const [infoOpen, setInfoOpen] = useState(false);
  const infoOpener = useRef<HTMLElement | null>(null);
  const daptiInfoCtx = useMemo<DaptiInfo | null>(
    () =>
      daptiInfoId && daptiInfoLabel
        ? {
            label: daptiInfoLabel,
            open: (opener) => {
              infoOpener.current = opener;
              markAnnouncementShownThisSession(daptiInfoId);
              captureDaptiInfoOpened(daptiInfoId, 'info_button');
              setInfoOpen(true);
            },
          }
        : null,
    [daptiInfoId, daptiInfoLabel],
  );
  const closeInfo = useCallback(() => {
    setInfoOpen(false);
    const opener = infoOpener.current;
    infoOpener.current = null;
    // After the dialog's own restore, which a browser that does not focus a
    // clicked button (Safari) would leave on <body>.
    if (opener?.isConnected) setTimeout(() => opener.focus(), 0);
  }, []);

  // Persist the desktop rail preference to a cookie so the SERVER renders the
  // correct width on the next load (no flash) — see AdminLayout.
  const toggleCollapse = () => {
    // Resting collapsed on a page's behalf: opening it is the person's
    // answer, kept for that conversation. Over an open preference that is all (the
    // preference is not written); over a collapsed one the click also opens
    // the preference, as it would anywhere else.
    if (autoCollapsed) {
      declineRailAutoCollapse();
      if (!collapsed) return;
    }
    setCollapsed((c) => {
      const next = !c;
      try {
        localStorage.setItem(NAV_COLLAPSED_KEY, next ? '1' : '0');
        const secure = window.location.protocol === 'https:' ? '; secure' : '';
        document.cookie = `${NAV_COLLAPSED_KEY}=${next ? '1' : '0'}; path=/; max-age=31536000; samesite=lax${secure}`;
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const cancelPeek = () => {
    if (peekTimer.current) clearTimeout(peekTimer.current);
    peekTimer.current = null;
  };

  const onRailPointerEnter = (e: ReactPointerEvent<HTMLElement>) => {
    // Touch has no hover: a tap must not smear a 240px panel over the very
    // link it is about to follow.
    if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
    // Mid-drag. dnd-kit's PointerSensor listens on the document rather than
    // capturing the pointer, so dragging a question past the canvas's left
    // edge really does enter the rail.
    if (e.buttons !== 0) return;
    cancelPeek();
    peekTimer.current = setTimeout(() => setPeeking(true), PEEK_OPEN_MS);
  };

  /** Focus is deliberate, so it opens with no intent delay. */
  const onRailFocus = () => {
    cancelPeek();
    setPeeking(true);
  };

  // Deferred AND self-rescheduling, for two situations that are really one:
  //   · the pointer leaves the rail to reach a menu the rail opened, whose
  //     panel is portalled to <body> (anchored-menu.tsx). Collapsing under an
  //     open panel STRANDS it: AnchoredMenu places once and re-places only on
  //     scroll/resize, never on its anchor moving, so the panel would be left
  //     pointing at where the trigger used to be.
  //   · that panel is then dismissed by a click on the canvas, after which no
  //     further pointer or focus event ever reaches the rail. The re-check
  //     closes the peek on the next tick instead of leaving it open forever.
  //
  // The marker is asked for globally rather than per-menu because on this route
  // the only AnchoredMenus in the tree ARE the rail's own menus (the other caller,
  // member-row-actions, lives under /admin/account). If one ever opens from the
  // canvas, the worst it does is hold the peek open while it is up.
  const closePeek = () => {
    cancelPeek();
    const tick = () => {
      const keep =
        !!document.querySelector('[data-anchored-menu]') ||
        !!railRef.current?.contains(document.activeElement);
      if (keep) {
        peekTimer.current = setTimeout(tick, PEEK_CLOSE_MS);
        return;
      }
      peekTimer.current = null;
      setPeeking(false);
    };
    peekTimer.current = setTimeout(tick, PEEK_CLOSE_MS);
  };

  // The width flip moves an open menu's trigger without firing a resize, and
  // resize is one of the two signals AnchoredMenu re-measures on. Hand it one.
  const onRailTransitionEnd = (e: ReactTransitionEvent<HTMLElement>) => {
    if (e.propertyName !== 'width' || e.target !== e.currentTarget) return;
    window.dispatchEvent(new Event('resize'));
  };

  useEffect(() => cancelPeek, []);

  // Leaving the editor drops the peek, and it has to be done here because
  // nothing else would: clicking a rail link navigates away with the pointer
  // and the focus both still INSIDE the rail, so neither `pointerleave` nor
  // `blur` ever fires. Off the editor route `peeking` is not read, so it would
  // sit there as a stale `true` and the next editor opened from the list would
  // start 240px wide over its own canvas, with the pointer nowhere near the
  // rail and therefore no `pointerleave` coming to close it.
  useEffect(() => {
    if (!studio) setPeeking(false);
  }, [studio]);

  // Lock body scroll + close on Escape + move focus into the drawer on open (R28).
  useEffect(() => {
    // Only while open, and put back what was there: writing '' on every mount
    // wiped the scroll lock of a surface that opened with the page (the
    // submissions sheet from a `?response=` link), which also hid it from the
    // announcement pop-up's "is something else up?" check.
    const body = document.body;
    const prevOverflow = body.style.overflow;
    if (drawerOpen) body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // WCAG 1.4.13 Dismissible, for the pointer case it is written about.
      // With the caret INSIDE the rail, Escape leaves the peek alone on
      // purpose: collapsing a rail whose focus ring is on an icon-only link
      // is worse than not dismissing.
      if (!railRef.current?.contains(document.activeElement)) setPeeking(false);
      // A dialog opened from the drawer ("New workspace") owns this Escape: it
      // closes that dialog and leaves the drawer it came from open. The dialog
      // is portalled to <body>, so it is found by `aria-modal`, not by being
      // inside the drawer (which is `role="dialog"` itself, open or not).
      if (document.querySelector('[aria-modal="true"]')) return;
      // Nor does it close with a menu opened from it (Help, the switchers),
      // which took this Escape for itself and gives the focus back to its button.
      if (e.defaultPrevented) return;
      setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKey);
    if (drawerOpen) drawerRef.current?.querySelector<HTMLElement>('a,button')?.focus();
    return () => {
      if (drawerOpen) body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [drawerOpen]);

  const brand = (
    // px-3 matches the nav links' own padding, so the wordmark's left edge lands
    // on the same column as the nav icons instead of hanging 3.5px outside it.
    <div className={`flex items-center gap-2 ${railCollapsed ? 'flex-col px-0' : 'px-3'}`}>
      {/* Inside the app the shell already says Dapta, so the rail carries the
          product wordmark alone — at ~3:1 it reads at a size where the 6:1 full
          lockup turns to mush. Collapsed to 64px, only the mark fits. */}
      {railCollapsed ? (
        <BrandMark className="h-6 w-auto text-foreground" labelled />
      ) : (
        <BrandWordmark className="h-6 w-auto text-foreground" labelled />
      )}
      <AppSwitcher messages={messages.switcher} />
      {/* Outside the editor this is the desktop preference, saved to the cookie.
          Inside it, it drives the peek and nothing else: hover is the primary
          way in, but hover is not available to a touch device wide enough to
          get the desktop rail instead of the drawer (an iPad, a touch laptop),
          and it is not available from the keyboard either. Without this button
          those two have no way to read the rail at all, which is the state the
          editor was in before: the toggle was not merely hidden here, it was
          absent from the DOM. */}
      <button
        type="button"
        onClick={
          studio
            ? () => {
                cancelPeek();
                setPeeking((p) => !p);
              }
            : toggleCollapse
        }
        data-testid="rail-toggle"
        aria-expanded={!railCollapsed}
        aria-label={railCollapsed ? messages.expand : messages.collapse}
        title={railCollapsed ? messages.expand : messages.collapse}
        className={`hidden rounded-md p-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground active:scale-[0.98] md:inline-flex ${railCollapsed ? '' : 'ml-auto'}`}
      >
        <i aria-hidden className={`pi ${railCollapsed ? 'pi-angle-double-right' : 'pi-angle-double-left'}`} style={{ fontSize: 16 }} />
      </button>
    </div>
  );

  // The footer: the theme toggle (with Help beside it while the rail is open)
  // and the profile button last. The referral entry, and Help in the folded
  // rail, come right above it (`renderFoot`).
  // The profile button is the door to Account settings and Log out (see
  // profile-menu.tsx) — the loose "view public page" and "sign out" icons that
  // used to sit beside the toggle are gone, so the identity row no longer has
  // to share its width with a strip of 44px targets. The address gets the full
  // rail; the toggle keeps its own row so it stays a 44px hit target (R28).
  // The mobile drawer is always full-width, so its footer renders expanded
  // regardless of the DESKTOP rail state — hence a param, not the shared const.
  // `onNavigate` lets the drawer close itself when an account entry is chosen.
  //
  // `shrink-0`: the footer never gives up height. When the menu is taller than
  // the window it is the nav between the header and this footer that scrolls
  // (see `navScrollClass`), so the theme toggle and the profile row stay at
  // the foot of the sidebar whatever the length of the list.
  // The sidebar is three stacked parts in a full-height column: the header
  // (wordmark, workspace switcher) and the footer keep their height, and the
  // nav between them takes the rest and is the ONLY thing that scrolls. Before,
  // the whole <aside> was the scroll container, so on a window shorter than the
  // menu the wheel over the rail slid the wordmark off the top and the footer
  // up with it, and a page scrolled with the pointer over the rail left the
  // logo row clipped at the top edge.
  //
  // The nav is a scroll box, and a scroll box clips on both axes. The negative
  // margin and the matching padding hand it the sidebar's own padding as room,
  // so the focus outline (2px at a 2px offset) and the glow of "Connect your
  // agent" paint inside it as they did when the <aside> was the scroller,
  // while the rows sit exactly where they did: nothing moves when everything
  // fits. The vertical 12px is taken from the 24px gaps around the nav.
  //
  // Its last part is the foot's own (`renderFoot`), so the footer is two rows
  // tall whatever the rail shows: see `foot-pinned` in globals.css. Pinned, the
  // foot covers the end of the list, so the scroll padding is its height and a
  // link reached with Tab stops above it, not under it.
  const navScrollClass = (navCollapsed: boolean, ownHelpRow: boolean) =>
    cn(
      'flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto no-scrollbar -my-3 py-3',
      navCollapsed ? '-mx-2 px-2' : '-mx-4 px-4',
      (referral || ownHelpRow) && 'foot-pinned:-mb-6 foot-pinned:pb-0 foot-pinned:scroll-pb-16',
      referral && ownHelpRow && 'foot-pinned:scroll-pb-28',
    );

  const rail: RailProps = {
    nav: messages.nav,
    docsHref,
    newTab: messages.switcher.opensNewTab,
    badgeItem,
    playbooksBadge,
    badge: messages.newBadge,
    productHunt: productHunt ? messages.productHunt : null,
  };

  // The rows above the footer, at the end of the nav: the referral entry
  // (while the program is on), then Help when it has a row of its own. While
  // the window is tall enough for the whole menu they are pinned to the bottom
  // of it and read as one foot with the footer. On a shorter one they scroll
  // with the list, so what gives way is the foot and not the menu.
  //
  // Help has its own row in the folded rail, and in the builder at both
  // widths: there the rail widens under the pointer, and a button that moved
  // from its column to the theme toggle's side would hand the click aimed at
  // it to a neighbour. For the same reason the builder's folded rail leaves the
  // foot out while it would scroll: the wide rail, one hover away, has it. A
  // touch screen has no hover, so there it scrolls like anywhere else.
  const helpRow = (footCollapsed: boolean) => footCollapsed || studio;
  const renderFoot = (footCollapsed: boolean, ownHelpRow: boolean, onNavigate?: () => void) =>
    referral || ownHelpRow ? (
      <div
        data-testid="sidebar-foot"
        className={cn(
          'mt-auto shrink-0 bg-sidebar foot-pinned:sticky foot-pinned:bottom-0 foot-pinned:pb-1',
          // As wide as the nav's scroll box, so a row scrolling under it is
          // covered to the edge, glow included.
          footCollapsed ? '-mx-2 px-2' : '-mx-4 px-4',
          footCollapsed && studio && '[@media(hover:hover)]:hidden foot-pinned:block',
        )}
      >
        <div className={cn('flex flex-col gap-1 border-t border-border pt-3', footCollapsed && 'items-center')}>
          {referral ? (
            <ReferralNavEntry referral={referral} m={messages.referral} collapsed={footCollapsed} onOpen={openReferral} />
          ) : null}
          {ownHelpRow ? (
            // Alone in its row, an icon still: in its column, not centred, when the rail is wide.
            <span className={cn('flex', !footCollapsed && 'self-start')}>
              <HelpMenu {...rail} onNavigate={onNavigate} />
            </span>
          ) : null}
        </div>
      </div>
    ) : null;

  const renderFooter = (footerCollapsed: boolean, ownHelpRow: boolean, onNavigate?: () => void) => (
    <div
      data-testid="sidebar-footer"
      className={cn(
        'mt-auto flex shrink-0 flex-col gap-1 border-t border-border pt-3',
        (referral || ownHelpRow) && 'foot-pinned:border-t-0 foot-pinned:pt-0',
        footerCollapsed && 'items-center',
      )}
    >
      {/* Icon actions stay reachable in the collapsed rail too. */}
      <span className="flex items-center">
        <ThemeToggle pref={themePref} m={messages.theme} />
        {ownHelpRow ? null : (
          <span>
            <HelpMenu {...rail} onNavigate={onNavigate} />
          </span>
        )}
      </span>
      {/* In the builder the avatar alone takes the two-line row's height, so
          widening the rail lifts nothing above it. */}
      <span className={studio ? 'flex min-h-12 w-full items-center justify-center' : 'contents'}>
        <ProfileMenu
          user={user}
          collapsed={footerCollapsed}
          m={messages.profileMenu}
          nav={accountNav}
          onNavigate={onNavigate}
        />
      </span>
    </div>
  );

  // "I'll finish later" waits only on the home while the script is on its way
  // to a form. On any other page, with no script in this browser, or once the
  // script had a turn that failed, nothing leads the person, so it shows at once.
  // CSS keeps it off only until the script is read (`untilScriptRead`): read
  // and still shown, a turn of it failed.
  const exitWaits = menuHeld && !menuHold.exitDue && !exitOverdue;
  const exitShown = menuHeld && !(exitWaits && onboardingScriptLeads);

  return (
    // In the builder the shell is exactly one screen tall and never scrolls as
    // a page: <main> becomes a column, the referral banner (when shown) takes
    // its 48px from the top and the builder (`flex-1 min-h-0`) the rest, so
    // its bottom edge is on screen whatever sits above it (the banner, the
    // mobile top bar). Closing the banner unmounts it and the builder grows
    // into the room at once. Every other page is as tall as its content.
    //
    // The home with the chat with Dapti (`data-dapti-home`, admin/page.tsx) is
    // one screen too, from `md` up: the document never scrolls there, <main>
    // is a column (the referral strip, then the home), and only the home's
    // own regions scroll (the messages; the start page when it is taller than
    // the window). `overflow-clip`, not `hidden`: a clipped box is no scroll
    // container, so no `scrollIntoView` can move it either. Positioned too, or
    // an absolutely placed element further down (an `sr-only` label in a long
    // conversation) escapes the clip and the document grows. Read from the
    // page's markup, so the server's first paint already has it, and the
    // home without the chat (and a phone, which locks itself) is untouched.
    //
    // While the onboarding holds the menu there is no rail: the bar is on top
    // at every width, so the shell stays a column.
    <div
      className={cn(
        studio
          ? 'flex h-dvh flex-col overflow-hidden'
          : 'flex min-h-dvh flex-col md:has-[[data-dapti-home]]:relative md:has-[[data-dapti-home]]:h-dvh md:has-[[data-dapti-home]]:overflow-clip',
        !menuHeld && 'md:flex-row',
      )}
    >
      {/* Mobile top bar (<768px). Inert while the drawer is open so focus can't
          escape the modal (WCAG 2.4.3 / APG modal-dialog).
          While the onboarding holds the menu it is the shell's only chrome, at
          every width: the same element (the chat's tabs and buttons live in
          its slots, and must not move when the menu comes back) with the menu
          button and the workspace chip out and the onboarding's parts in. */}
      <header
        inert={(drawerOpen && !menuHeld) || undefined}
        data-testid="mobile-top-bar"
        data-onboarding-bar={menuHeld || undefined}
        className={cn(
          'group/topbar sticky top-0 z-30 flex items-center gap-2 border-b border-border bg-sidebar px-3 py-2 has-[[data-top-bar-tabs]]:gap-1 max-[399px]:has-[[data-top-bar-tabs]]:gap-0 max-[399px]:has-[[data-top-bar-tabs]]:px-1',
          menuHeld ? 'shrink-0 flex-wrap md:h-[52px] md:flex-nowrap md:px-4 md:py-0' : 'md:hidden',
        )}
      >
        {menuHeld ? null : (
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label={messages.openNav}
            aria-expanded={drawerOpen}
            className="flex h-11 w-11 items-center justify-center rounded-md text-foreground hover:bg-muted active:scale-[0.98]"
          >
            <i aria-hidden className="pi pi-bars" style={{ fontSize: 20 }} />
          </button>
        )}
        {/* A page's segmented control (the home's Chat and Preview tabs), right
            after the menu. Empty on every other page, and then it takes no room. */}
        <div id={MOBILE_TOP_BAR_TABS_ID} className="flex min-w-0 flex-1 empty:hidden" />
        {/* The wordmark gives its place to the tabs while a page shows them
            (`data-top-bar-tabs`), in CSS so nothing flashes. */}
        <span className="contents group-has-[[data-top-bar-tabs]]/topbar:hidden" data-testid="mobile-top-bar-brand">
        {/* Under 360px the hamburger plus the wordmark crowds the bar, so the
            mark takes over. Done in CSS rather than JS so there is no flash on
            first paint and no resize listener. Only the visible one is
            displayed, so only one accessible name reaches the a11y tree. The
            switch sits on a wrapper of each: a build without the Dapta brand
            draws a fallback chip that does not take the class, and both used
            to show side by side. */}
        <span className="hidden items-center min-[360px]:flex">
          <BrandWordmark className="h-6 w-auto text-foreground" labelled />
        </span>
        <span className="flex items-center min-[360px]:hidden">
          <BrandMark className="h-6 w-auto text-foreground" labelled />
        </span>
        </span>
        {/* Which workspace this is, on a phone too (the switcher lives in the
            drawer): with several workspaces, and always for staff, with the
            Staff mark when it is entered by the staff grant. Opens the drawer. */}
        {menuHeld ? (
          pathname !== SCRIPT_HOME_PATH ? (
            <OnboardingBack m={messages.onboardingBar} />
          ) : null
        ) : mobileWorkspace ? (
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label={t(mobileWorkspaceStaff ? messages.workspaces.currentStaff : messages.workspaces.current, {
              name: mobileWorkspace.accountName,
            })}
            aria-expanded={drawerOpen}
            data-testid="mobile-workspace-chip"
            // Beside the tabs the chip steps aside too (its workspace is still
            // named in the drawer), except the Staff mark: a staff member keeps
            // the sign that this is a customer's workspace, as the mark alone.
            className={cn(
              'flex min-h-11 min-w-0 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-muted',
              !mobileWorkspaceStaff && 'group-has-[[data-top-bar-tabs]]/topbar:hidden',
              mobileWorkspaceStaff && 'group-has-[[data-top-bar-tabs]]/topbar:shrink-0 group-has-[[data-top-bar-tabs]]/topbar:px-1',
            )}
          >
            {/* The Staff mark first, so a long name truncates and the mark never does. */}
            {mobileWorkspaceStaff ? (
              <span aria-hidden className="shrink-0 rounded-sm bg-muted px-1 py-0.5 text-2xs font-medium">
                {messages.workspaces.staff}
              </span>
            ) : null}
            <span aria-hidden className="truncate group-has-[[data-top-bar-tabs]]/topbar:hidden">
              {mobileWorkspace.accountName}
            </span>
          </button>
        ) : null}
        {/* A page's own actions on a phone, beside the title instead of on a
            row of their own (the home's chat portals Conversations and New
            conversation here). Empty on every other page. */}
        {/* Empty, it still pushes the onboarding's own parts to the end. */}
        <div id={MOBILE_TOP_BAR_ACTIONS_ID} className={cn('ml-auto flex items-center gap-1', !menuHeld && 'empty:hidden')} />
        {menuHeld && exitShown ? (
          <OnboardingExit
            m={messages.onboardingBar}
            untilScriptRead={exitWaits && !onboardingScript}
            onLeft={() => setLeftAccount(currentAccountId ?? '')}
          />
        ) : null}
        {menuHeld ? (
          <OnboardingAccountMenu user={user} locale={locale} m={messages.onboardingBar} logOut={messages.profileMenu.logOut} />
        ) : null}
      </header>

      {/* Desktop sidebar — flush, bordered, collapsible rail.
          Pinned to the viewport (`sticky h-dvh`) rather than left to stretch
          with the page. As a plain flex item it grew to the FULL document
          height — 2834px on Settings — which dragged the `mt-auto` footer, and
          with it the account name and sign-out, ~2000px below the fold. The
          editor never showed the bug only because that route is a one-screen
          `h-dvh overflow-hidden` shell. The rail itself never scrolls: on a
          window shorter than the menu only the nav does (`navScrollClass`),
          between a header and a footer that stay put. */}
      {/* In the editor the rail leaves the flow and this spacer holds its
          column, so `<main>`'s box is identical at every peek state: the rail
          widens OVER the canvas rather than pushing it. Reflowing a
          one-screen, `overflow-hidden` three-column builder every time the
          pointer passes the left edge is not something anyone could work in. */}
      {studio && !menuHeld ? <div aria-hidden className="hidden w-[64px] shrink-0 md:block" /> : null}
      {menuHeld ? null : (
      <aside
        ref={railRef}
        onPointerEnter={studio ? onRailPointerEnter : undefined}
        onPointerLeave={studio ? closePeek : undefined}
        // React's onFocus/onBlur are focusin/focusout, which bubble, so tabbing
        // into any control in the rail expands it and tabbing out collapses it.
        onFocus={studio ? onRailFocus : undefined}
        onBlur={studio ? closePeek : undefined}
        onTransitionEnd={studio ? onRailTransitionEnd : undefined}
        // Folded, the whole menu needs a taller window before its foot can be
        // pinned. The builder's rail rests folded and widens under the
        // pointer, and its foot is pinned at both widths or at neither: the
        // folded rail's height decides for both, or the foot covers More.
        data-foot-late={railCollapsed || studio || undefined}
        // `md:z-30` is load-bearing, not decoration. The rail is a stacking
        // context at `z-auto` sitting BEFORE <main> in the DOM, so overlaying
        // the canvas at auto would let every `relative` question card paint
        // over it (the bug anchored-menu.tsx exists to work around). 30 is the
        // shell-chrome tier already: above the canvas, below the pickers and
        // modals inside <main> (50) and below the rail's own portalled menus
        // (55), which therefore still win against the rail that opened them.
        //
        // The width transition needs no `motion-reduce:` variant: globals.css
        // already zeroes every transition under prefers-reduced-motion.
        //
        // No overflow of its own: the nav inside scrolls (`navScrollClass`).
        // Under 480px tall (a phone on its side) the gaps halve: the rows need it.
        className={`hidden shrink-0 flex-col gap-6 border-r border-border bg-sidebar py-4 transition-[width] md:flex md:h-dvh [@media(max-height:480px)]:gap-3 ${
          studio ? 'md:fixed md:left-0 md:top-0 md:z-30' : 'md:sticky md:top-0'
        } ${railCollapsed ? 'w-[64px] px-2' : 'w-60 px-4'}`}
      >
        <div data-testid="sidebar-header" className="flex shrink-0 flex-col gap-6 [@media(max-height:480px)]:gap-3">
          {brand}
          {/* Directly under the wordmark and above the nav: which tenant every
              link below belongs to, and where a new one is made. Always
              rendered: "New workspace" has to exist before there is a second
              workspace to switch to. */}
          {currentAccountId ? (
            <WorkspaceSwitcher
              workspaces={workspaces}
              currentAccountId={currentAccountId}
              collapsed={railCollapsed}
              staff={staff}
              currentFallback={sessionWorkspace}
              m={messages.workspaces}
            />
          ) : null}
        </div>
        {/* The scrollbar is hidden, the scrolling is not. On a short window
            the nav overflows, and a classic scrollbar drew a gray track down
            the rail and took 11px of a 64px column, shoving every icon left.
            Wheel, touch and a Tab into an off-screen link still scroll it.
            See `.no-scrollbar`. */}
        <nav aria-label="Primary" data-testid="sidebar-nav" className={navScrollClass(railCollapsed, helpRow(railCollapsed))}>
          <NavLinks
            collapsed={railCollapsed}
            {...rail}
            groupsOpen={navGroups.open}
            onToggleGroup={navGroups.toggle}
            dapti={dapti}
          />
          {renderFoot(railCollapsed, helpRow(railCollapsed))}
        </nav>
        {renderFooter(railCollapsed, helpRow(railCollapsed))}
      </aside>
      )}

      {/* Mobile drawer + backdrop */}
      {drawerOpen && !menuHeld ? (
        <button
          type="button"
          aria-hidden
          tabIndex={-1}
          onClick={() => setDrawerOpen(false)}
          className="fixed inset-0 z-40 bg-background/80 md:hidden"
        />
      ) : null}
      {menuHeld ? null : (
      <aside
        ref={drawerRef}
        // Built like the desktop rail: header and footer fixed, the nav between
        // them is what scrolls on a short screen (`navScrollClass`).
        className={`fixed inset-y-0 left-0 z-50 flex w-[82vw] max-w-[320px] flex-col gap-6 border-r border-border bg-sidebar p-4 transition-transform md:hidden ${
          drawerOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
        role="dialog"
        aria-label="Primary"
        // Containment is `inert` on everything else, NOT aria-modal. The rail's
        // popup menus render through a portal at the end of <body> — they have
        // to, or the drawer's own overflow clips them (see anchored-menu.tsx) —
        // and aria-modal means "hide everything outside this subtree", which
        // would hide those menus from assistive tech on mobile and nowhere
        // else. While the drawer is open the header and <main> are inert and
        // the desktop rail is display:none, so the only things reachable are
        // the drawer and the menu it opened. That is the containment aria-modal
        // was there to express, minus the collateral damage.
        inert={!drawerOpen || undefined}
      >
        <div data-testid="sidebar-header" className="flex shrink-0 flex-col gap-6">
          <div className="flex items-center gap-2 px-2">
            {/* The drawer is 82vw capped at 320px, so the wordmark always fits. */}
            <BrandWordmark className="h-6 w-auto text-foreground" labelled />
            <AppSwitcher messages={messages.switcher} />
          </div>
          {currentAccountId ? (
            <WorkspaceSwitcher
              workspaces={workspaces}
              currentAccountId={currentAccountId}
              staff={staff}
              currentFallback={sessionWorkspace}
              m={messages.workspaces}
            />
          ) : null}
        </div>
        <nav data-testid="sidebar-nav" className={navScrollClass(false, false)}>
          <NavLinks
            collapsed={false}
            {...rail}
            onNavigate={() => setDrawerOpen(false)}
            groupsOpen={navGroups.open}
            onToggleGroup={navGroups.toggle}
            dapti={dapti}
          />
          {renderFoot(false, false, () => setDrawerOpen(false))}
        </nav>
        {renderFooter(false, false, () => setDrawerOpen(false))}
      </aside>
      )}

      <main
        inert={(drawerOpen && !menuHeld) || undefined}
        className={
          studio
            ? 'flex min-h-0 min-w-0 flex-1 flex-col bg-background'
            : 'min-w-0 flex-1 bg-background md:has-[[data-dapti-home]]:flex md:has-[[data-dapti-home]]:min-h-0 md:has-[[data-dapti-home]]:flex-col md:has-[[data-dapti-home]]:overflow-clip'
        }
      >
        {/* The referral banner, at the top of the main area, the form builder
            included: there <main> is a column and the builder fills what the
            strip leaves it (see the shell's root above). */}
        {referral?.banner && !holdInterruptions ? (
          <ReferralBanner
            count={referral.count}
            goal={referral.goal}
            badgeLabel={referral.banner.badgeLabel}
            m={messages.referral}
            onOpen={openReferralDialog}
          />
        ) : null}
        {/* The badge switch opens the same dialog, from Brand kit or the Design panel. */}
        <ReferralDialogContext.Provider value={referral ? openReferralDialog : null}>
          <DaptiInfoContext.Provider value={daptiInfoCtx}>{children}</DaptiInfoContext.Provider>
        </ReferralDialogContext.Provider>
      </main>
      {announcement?.copy ? (
        <AnnouncementModal
          open={modalOpen}
          onClosed={() => setModalOpen(false)}
          id={announcement.id}
          copy={announcement.copy}
          cta={announcement.cta}
          completesOnVisit={announcement.completesOnVisit !== false}
          visual={announcement.visual}
          closeLabel={announcement.closeLabel}
          docs={announcement.docs ?? null}
          theme={themePref}
        />
      ) : null}
      {daptiInfo ? (
        <AnnouncementModal
          open={infoOpen}
          onClosed={closeInfo}
          id={daptiInfo.id}
          copy={daptiInfo.copy}
          cta={daptiInfo.cta}
          visual={daptiInfo.visual}
          closeLabel={daptiInfo.closeLabel}
          docs={daptiInfo.docs}
          theme={themePref}
          onDemand
        />
      ) : null}
      {/* The toast on a new referral and the celebration at the goal. On
          every page, the form builder included: the banner is gone at the
          goal, so the celebration stands on its own. Held while the
          onboarding script runs or the workspace is in its quiet start, and
          shown when that ends. */}
      {referral ? (
        <ReferralMoments
          held={holdInterruptions}
          link={referral.link}
          count={referral.count}
          goal={referral.goal}
          unlocked={referral.unlocked === true}
          badgeLabel={referral.badgeLabel}
          m={messages.referral}
        />
      ) : null}
      {referral ? (
        <ReferralShareModal
          open={referralOpen}
          onClose={() => setReferralOpen(false)}
          link={referral.link}
          count={referral.count}
          goal={referral.goal}
          badgeLabel={referral.badgeLabel}
          m={messages.referral}
          surface={referralSurface}
        />
      ) : null}
    </div>
  );
}
