import { useId, type SVGProps } from 'react';

/**
 * Dapti's marks in dForms.
 *
 * Dapti is Dapta's assistant, drawn in Dapta's admin panel as a small robot in
 * a hood with a headset: a dark visor with two bright eyes, ear cups and a mic
 * boom, on a lime disc (`assets/dapty/dapti avatar.png` there). These are the
 * same robot redrawn flat for dForms: the disc is the signal green, the eyes
 * are the same green, and the chest carries the green square of the dForms
 * full stop. Vector, so it stays sharp from the 20px rail to a large tile, and
 * no raster to load.
 *
 * - `DaptiAvatar`: the full-colour avatar, where Dapti speaks (the name over
 *   each answer, the chat's top bar). Its colours are literal, so it reads the
 *   same on paper and on ink; only its rim follows the theme (`--signal-edge`,
 *   the line every signal fill gets so the disc clears 3:1 on paper).
 * - `DaptiGlyph`: the one-colour line icon for the rail, drawn on the same
 *   24px grid, 2px stroke and round joins as the rail's other icons (Lucide,
 *   `app/icons.css`), in `currentColor`, so it follows the rail's idle, hover
 *   and active colours like they do.
 *
 * Both are decorative by default (the name is always written beside them);
 * pass `title` where one stands alone.
 */

const GREEN = '#3ddc84';
const INK = '#16181c';
const SHELL = '#f4f2ec';

type MarkProps = Omit<SVGProps<SVGSVGElement>, 'children'> & {
  /** Rendered square, in px. */
  size?: number;
  /** An accessible name, for a mark with no text beside it. */
  title?: string;
};

function a11y(title: string | undefined) {
  return {
    role: title ? 'img' : 'presentation',
    'aria-hidden': title ? undefined : true,
    focusable: 'false' as const,
  };
}

/** Dapti's full-colour avatar: the robot on the green disc. */
export function DaptiAvatar({ size = 24, title, ...props }: MarkProps) {
  // A clip path needs an id, and two avatars are routinely on screen at once
  // (every answer has one): a shared constant id resolves to the first, which
  // breaks as soon as that one is in a `display: none` subtree.
  const clip = useId();
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      data-dapti-avatar=""
      {...a11y(title)}
      {...props}
    >
      {title ? <title>{title}</title> : null}
      <defs>
        <clipPath id={clip}>
          <circle cx="16" cy="16" r="16" />
        </clipPath>
      </defs>
      <circle cx="16" cy="16" r="16" fill={GREEN} />
      {/* The hood, cut by the disc, with the dForms green square on the chest. */}
      <g clipPath={`url(#${clip})`}>
        <path d="M5.5 33c0-5.6 4.7-9.4 10.5-9.4S26.5 27.4 26.5 33z" fill={SHELL} />
        <rect x="11" y="27.3" width="2.6" height="2.6" rx="0.6" fill={GREEN} />
      </g>
      {/* Headset band, behind the head. */}
      <path d="M6.3 15.4a9.7 9.7 0 0 1 19.4 0" fill="none" stroke={INK} strokeWidth="1.7" strokeLinecap="round" />
      <rect x="7.6" y="6.9" width="16.8" height="15.8" rx="7" fill={SHELL} />
      {/* Visor and eyes. */}
      <rect x="9.5" y="9.9" width="13" height="9.6" rx="4.8" fill={INK} />
      <ellipse cx="13.5" cy="14.7" rx="1.35" ry="2" fill={GREEN} />
      <ellipse cx="18.5" cy="14.7" rx="1.35" ry="2" fill={GREEN} />
      {/* Ear cups and the mic boom. */}
      <rect x="5" y="13.4" width="3.8" height="6.4" rx="1.9" fill={INK} />
      <rect x="23.2" y="13.4" width="3.8" height="6.4" rx="1.9" fill={INK} />
      <path d="M25 19.5c-.3 2.5-2 3.8-4.6 3.9" fill="none" stroke={INK} strokeWidth="1.2" strokeLinecap="round" />
      <circle cx="19.9" cy="23.4" r="1.15" fill={INK} />
      {/* The rim: the theme's signal edge (equal to the fill on ink, darker on paper). */}
      <circle cx="16" cy="16" r="15.5" fill="none" strokeWidth="1" style={{ stroke: 'var(--signal-edge, #1fa35a)' }} />
    </svg>
  );
}

/** Dapti's one-colour rail icon: the robot's head and headset, in `currentColor`. */
export function DaptiGlyph({ size = 20, title, ...props }: MarkProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      data-dapti-glyph=""
      {...a11y(title)}
      {...props}
    >
      {title ? <title>{title}</title> : null}
      <path d="M3.5 13v-1a8.5 8.5 0 0 1 17 0v1" />
      <rect x="6.5" y="7.5" width="11" height="11" rx="4.5" />
      <path d="M10.25 12v2M13.75 12v2" />
      <rect x="2" y="12" width="3" height="5.5" rx="1.5" fill="currentColor" stroke="none" />
      <rect x="19" y="12" width="3" height="5.5" rx="1.5" fill="currentColor" stroke="none" />
    </svg>
  );
}
