'use client';

import type { ReactNode } from 'react';
import { DaptaMark } from './brand/dapta-logo';
import { DcalLogo } from './ui/dcal-logo';
import { GoHighLevelLogo, GoogleSheetsLogo, ProviderLogo } from './ui/provider-logo';
import { useLogoRotation } from './logo-rotation';

/**
 * Every service dForms draws a mark for. Webhooks are not here: a webhook has
 * no brand mark, only a generic icon.
 */
export type IntegrationLogo =
  | 'hubspot'
  | 'salesforce'
  | 'gohighlevel'
  | 'google-sheets'
  | 'calendly'
  | 'dcal'
  | 'dapta';

/**
 * The three main services the Integrations item stands for, in the order they
 * take turns. HubSpot first: it is the static icon under reduced motion, and
 * the most familiar "this connects to other tools" mark of the set. All third
 * parties, so a fork's rail shows the same three.
 */
export const INTEGRATION_LOGOS = ['hubspot', 'salesforce', 'gohighlevel'] as const satisfies readonly IntegrationLogo[];

/** The service's name as it brands itself; never translated. */
export const INTEGRATION_NAMES: Record<IntegrationLogo, string> = {
  hubspot: 'HubSpot',
  salesforce: 'Salesforce',
  gohighlevel: 'HighLevel',
  'google-sheets': 'Google Sheets',
  calendly: 'Calendly',
  dcal: 'dCal',
  dapta: 'Dapta',
};

/**
 * One service's mark, as the rail and the Home's integrations banner draw it.
 *
 * Every mark is the one the app already ships for that service, never redrawn
 * here: `provider-logo.tsx` (HubSpot, Salesforce, Calendly, Google Sheets,
 * HighLevel), `dcal-logo.tsx` and Dapta's `d` from `brand/dapta-logo.tsx`.
 * Brand marks keep their colours; dCal's `dC` and Dapta's bowl take
 * `currentColor`, so they follow the row's ink in light and in dark.
 */
export function IntegrationMark({ logo, size }: { logo: IntegrationLogo; size: number }): ReactNode {
  switch (logo) {
    case 'google-sheets':
      return <GoogleSheetsLogo size={size} />;
    case 'gohighlevel':
      return <GoHighLevelLogo size={size} />;
    case 'dcal':
      // A wordmark about 1.6:1, so it is sized by its width to fit the square.
      return <DcalLogo width={size} />;
    case 'dapta':
      return <DaptaMark width={size} height={size} />;
    default:
      return <ProviderLogo provider={logo} size={size} />;
  }
}

/**
 * The icon of the rail's Integrations item: the marks of the services dForms
 * connects to, taking turns with the same crossfade, timing and rules as the
 * "Connect your agent" logos (`useLogoRotation`, the `.mcp-logos` styles), on
 * the same instant as them: still while the pointer is on the row, never moving under
 * `prefers-reduced-motion` (HubSpot is then the icon), and a fixed square, so
 * nothing around it shifts while it turns.
 *
 * Decoration only: the row's label ("Integrations") is its accessible name, so
 * the stack is `aria-hidden` and a screen reader hears one stable name.
 */
export function IntegrationLogos({ size = 20, paused = false }: { size?: number; paused?: boolean }) {
  const index = useLogoRotation(INTEGRATION_LOGOS.length, { paused });
  return (
    <span
      aria-hidden
      data-testid="integration-logos"
      className="mcp-logos shrink-0"
      style={{ width: size, height: size }}
    >
      {INTEGRATION_LOGOS.map((logo, i) => (
        <span
          key={logo}
          data-logo={logo}
          data-active={i === index ? 'true' : undefined}
          className={`mcp-logos__logo flex items-center justify-center${i === index ? ' is-active' : ''}`}
        >
          <IntegrationMark logo={logo} size={size} />
        </span>
      ))}
    </span>
  );
}
