/**
 * The onboarding wizard's question bank.
 *
 * Each question is a real `FormStep` — the same shape a form author's questions
 * have — so the wizard renders through `StepInput`, the product's own renderer,
 * rather than a lookalike built beside it. That is the point: the first thing a
 * new user sees IS a Dapta form, and it cannot drift away from one, because a
 * change to how forms render changes this screen too.
 *
 * Values are the enums the API validates against (@quill/types); labels come
 * from the i18n catalog at render time. Keeping copy out of here is what lets
 * the same bank serve both locales without a parallel Spanish structure that
 * could silently drift out of step with the English one.
 */
import type { FormsMessages } from '@quill/shared';
import type { FormStep } from '@quill/engine';
import {
  ONBOARDING_COHORTS,
  ONBOARDING_CRMS,
  ONBOARDING_INDUSTRIES,
  ONBOARDING_LEAD_SOURCES,
  ONBOARDING_STEPS,
  ONBOARDING_USE_CASES,
  onboardingSteps,
  type OnboardingCohort,
  type OnboardingFlow,
  type OnboardingLeadVolume,
  type OnboardingStep,
} from '@quill/types';

type OnboardingMessages = FormsMessages['admin']['onboarding'];

/** Every step that is a QUESTION — `template` is the picker, not one of these. */
export type WizardQuestionKey = Exclude<OnboardingStep, 'template'>;

export interface WizardQuestion {
  key: WizardQuestionKey;
  /** Which `OnboardingProgress` field this question's answer patches. */
  field: 'role' | 'industry' | 'useCase' | 'crm' | 'phone' | 'leadVolume' | 'leadSource';
  /** The step `StepInput` renders — a real form question, not a lookalike. */
  step: FormStep;
  /** Icons of the app (`pi-…`, app/icons.css) by option value, for cards that carry no `icon`. */
  optionIcons?: Readonly<Record<string, string>>;
  /** The answer a person can put in their own words, and the field that asks for them. */
  own?: WizardOwnWords;
}

/**
 * The text field that opens under one option of a question. The text travels
 * BESIDE the answer (`field`), which stays a value of the closed list: that is
 * what the Dapta IAM and HubSpot take.
 */
export interface WizardOwnWords {
  /** The option it belongs to. */
  value: 'other';
  /** Which `OnboardingProgress` field the text patches. */
  field: 'purpose' | 'industryText';
  label: string;
  placeholder: string;
  /** Nothing goes on without it: the answer alone says nothing. */
  required: boolean;
}

/**
 * One icon per lead source, keyed by the enum so a new source cannot ship
 * without one. The ad channels get their real logos (vendored under
 * `/onboarding/` — never a third-party CDN on the product's first screen); the
 * rest are the marks Dapta's own sales quiz uses for the same options, so the
 * two products ask this question with the same face.
 */
const LEAD_SOURCE_ICONS: Readonly<Record<(typeof ONBOARDING_LEAD_SOURCES)[number], string>> = {
  none: '\u{1F6AB}',
  facebook_ads: '/onboarding/facebook.svg',
  google_ads: '/onboarding/google-ads.svg',
  outbound: '\u{1F4DE}',
  internal_lists: '\u{1F4CB}',
  other: '\u{2795}',
};

/**
 * One icon per CRM. Real logos for real products; `other`/`none` are answers
 * about the person, not products, so they keep glyphs. All vendored — a broken
 * CDN must never be able to blank the wizard's icons.
 */
const CRM_ICONS: Readonly<Record<(typeof ONBOARDING_CRMS)[number], string>> = {
  hubspot: '/onboarding/hubspot.svg',
  salesforce: '/onboarding/salesforce.svg',
  zoho_crm: '/onboarding/zoho.svg',
  clientify: '/onboarding/clientify.png',
  ghl: '/onboarding/ghl.png',
  odoo: '/onboarding/odoo.svg',
  bitrix24: '/onboarding/bitrix24.png',
  activecampaign: '/onboarding/activecampaign.svg',
  pipedrive: '/onboarding/pipedrive.svg',
  escala: '/onboarding/escala.png',
  other: '\u{2795}',
  none: '\u{1F6AB}',
};

/**
 * The CRM cards in DISPLAY order — products first, the escape hatches last.
 * The enum starts with `none` (it is the first thing the API should think of),
 * but a card wall that leads with "None" reads as an invitation to bail before
 * HubSpot has even been offered. Same order Dapta's sales quiz shows.
 */
const CRM_DISPLAY_ORDER: readonly (typeof ONBOARDING_CRMS)[number][] = [
  'hubspot',
  'salesforce',
  'zoho_crm',
  'clientify',
  'ghl',
  'odoo',
  'bitrix24',
  'activecampaign',
  'pipedrive',
  'escala',
  'other',
  'none',
];

/**
 * The slider's bounds — Dapta's sales quiz asks the same question with the same
 * rail (0–5000, steps of 25), so the two products feel like one hand.
 */
export const LEAD_VOLUME_SLIDER = { min: 0, max: 5000, step: 25, default: 0 } as const;

/**
 * Fold the slider's number into the IAM's `contacts_per_month` bucket — the
 * stored value stays the enum, so the blob, the API contract and the IAM sync
 * are untouched by the slider being a slider.
 *
 * The top of the rail maps to `5000_plus`: someone with 20,000 leads can only
 * express it by dragging to the end, so the end has to mean "this many or
 * more" rather than exactly 5000 — the one bucket a capped rail could
 * otherwise never produce.
 */
export function leadVolumeBucket(n: number): OnboardingLeadVolume {
  if (n >= LEAD_VOLUME_SLIDER.max) return '5000_plus';
  if (n > 1000) return '1001_5000';
  if (n > 500) return '501_1000';
  if (n > 200) return '201_500';
  if (n > 50) return '51_200';
  return '0_50';
}

/**
 * The use cases wear the app's own outlines (app/icons.css), drawn in the text
 * colour, so they hold their contrast on any background. Not the option's
 * `icon`: that is what a form's author picks, an emoji or an image.
 */
const USE_CASE_ICONS: Readonly<Record<(typeof ONBOARDING_USE_CASES)[number], string>> = {
  leads: 'pi-users',
  feedback: 'pi-comment',
  event: 'pi-calendar',
  application: 'pi-inbox',
  other: 'pi-pencil',
};

/**
 * Every question the wizard knows how to ask, in canonical order.
 *
 * `wizardQuestions` selects from this by cohort — nobody is shown all of it.
 * Order matches `ONBOARDING_STEPS`, which is what keeps `lastStep` monotonic and
 * both cohorts subsequences of one another.
 */
function allQuestions(m: OnboardingMessages): WizardQuestion[] {
  return [
    {
      // FIRST, and only for a cold signup. The wording is Dapta's own, verbatim:
      // a neutral field label under "tell us about you", never a verb. "What
      // number should we call you on?" announces a sales call, and the honest
      // answer to that is no — so it is not what either product asks.
      //
      // No question here can be skipped, this one included — decided 11-ago:
      // the phone number is what the Dapta pipeline creates the HubSpot contact
      // from, so a skippable phone is a contact that never exists.
      key: 'phone',
      field: 'phone',
      // The field LABEL ("Your phone number") is not on the step: `FormStep` has
      // no such field, and inventing one would put a wizard-only concept into
      // the form config contract. The wizard renders it beside the input.
      step: {
        key: 'phone',
        type: 'phone',
        question: m.phone.question,
        helper: m.phone.helper,
        placeholder: m.phone.placeholder,
      },
    },
    {
      // Second, deliberately. It is the most "for us" of the three, and the
      // middle is where an unglamorous question costs the least.
      key: 'industry',
      field: 'industry',
      step: {
        key: 'industry',
        type: 'dropdown',
        question: m.industry.question,
        helper: m.industry.helper,
        placeholder: m.industry.placeholder,
        options: ONBOARDING_INDUSTRIES.map((value) => ({
          value,
          label: m.industry.options[value],
        })),
      },
      // Optional: the list is long enough that most find theirs, and the
      // industry is background for Dapti, not what the form is about.
      own: {
        value: 'other',
        field: 'industryText',
        label: m.industry.ownLabel,
        placeholder: m.industry.ownPlaceholder,
        required: false,
      },
    },
    {
      // Cold cohort only — someone arriving from Dapta answered this in the
      // IAM's own `crm_usage` question. It is also the one answer here that is
      // an ACTION rather than a segment: Forms already syncs to HubSpot, so
      // "hubspot" is a connection to offer on day one.
      //
      // Cards with the products' real logos, not a searchable dropdown: a dozen
      // brands are recognized faster than they are typed, and it is how Dapta's
      // own sales quiz asks the identical question.
      key: 'crm',
      field: 'crm',
      step: {
        key: 'crm',
        type: 'multiple_choice',
        question: m.crm.question,
        helper: m.crm.helper,
        optionLayout: 'cards',
        showIcons: true,
        options: CRM_DISPLAY_ORDER.map((value) => ({
          value,
          label: m.crm.options[value],
          icon: CRM_ICONS[value],
        })),
      },
    },
    {
      // Cold cohort only — someone arriving from Dapta answered this in the
      // IAM's own `contacts_per_month` question. A slider rather than bucket
      // cards — same rail as Dapta's sales quiz — but the STORED value is still
      // the IAM's bucket, folded from the number at answer time
      // (`leadVolumeBucket`), so the two products' answers can be added up.
      key: 'lead_volume',
      field: 'leadVolume',
      step: {
        key: 'lead_volume',
        type: 'slider',
        question: m.leadVolume.question,
        helper: m.leadVolume.helper,
        min: LEAD_VOLUME_SLIDER.min,
        max: LEAD_VOLUME_SLIDER.max,
        step: LEAD_VOLUME_SLIDER.step,
        default: LEAD_VOLUME_SLIDER.default,
        sliderUnitLabel: m.leadVolume.unit,
      },
    },
    {
      // Asked of EVERYONE, including people from Dapta — the IAM has no
      // equivalent, so it is the only thing here nobody can answer on their
      // behalf, and the only genuinely new signal Forms sends back. Cards, so
      // the two channels with logos actually show them (a list row degrades an
      // image to initials by design).
      key: 'lead_source',
      field: 'leadSource',
      step: {
        key: 'lead_source',
        type: 'multiple_choice',
        question: m.leadSource.question,
        helper: m.leadSource.helper,
        optionLayout: 'cards',
        showIcons: true,
        options: ONBOARDING_LEAD_SOURCES.map((value) => ({
          value,
          label: m.leadSource.options[value],
          icon: LEAD_SOURCE_ICONS[value],
        })),
      },
    },
    {
      // Last, and adjacent to the template picker on purpose: this answer
      // pre-selects a card on the very next screen, so the momentum carries.
      key: 'use_case',
      field: 'useCase',
      step: {
        key: 'use_case',
        type: 'multiple_choice',
        question: m.useCase.question,
        helper: m.useCase.helper,
        optionLayout: 'cards',
        showIcons: true,
        options: ONBOARDING_USE_CASES.map((value) => ({
          value,
          label: m.useCase.options[value],
        })),
      },
      optionIcons: USE_CASE_ICONS,
      // Required: this answer IS what the form is for, and "something else"
      // alone got people a form about something they never asked for.
      own: {
        value: 'other',
        field: 'purpose',
        label: m.useCase.ownLabel,
        placeholder: m.useCase.ownPlaceholder,
        required: true,
      },
    },
  ];
}

/**
 * The questions THIS person is asked, in order.
 *
 * A cold signup answers all five; someone arriving from Dapta AI answers two.
 * The difference is not a shortcut — Dapta's `pre_signup` bank already holds
 * their industry, their CRM and a phone number, and re-asking is the plainest
 * way to tell a customer that the two products do not talk to each other.
 *
 * Role and use case survive for both, because Dapta asks neither: it collects no
 * role at all, and its `dapta_goals` question is about voice and text agents,
 * not about what someone wants a FORM for.
 *
 * A `flow` overrides the cohort's list: someone from the resource hub answers
 * two questions whoever they are (`ONBOARDING_HUB_STEPS`), and none at all
 * where the home leads with Dapti (`chat`): they go straight to Dapti, which
 * walks them through their guide and picks the form to offer from its topic.
 *
 * Everything downstream — the counter, `lastStep`, the drop-off buckets — reads
 * the length of THIS list rather than a constant, so the two cohorts cannot end
 * up counted against each other's denominator.
 */
export function wizardQuestions(
  m: OnboardingMessages,
  cohort: OnboardingCohort,
  flow?: OnboardingFlow,
  { chat = false }: { chat?: boolean } = {},
): WizardQuestion[] {
  if (flow === 'hub' && chat) return [];
  const wanted = onboardingSteps(cohort, flow);
  const questions = allQuestions(m).filter((q) => wanted.includes(q.key));
  if (flow !== 'hub') return questions;
  // On the way to a guide no first form follows: the use case only steers what
  // is recommended after it, and its helper says so.
  return questions.map((q) => (q.key === 'use_case' ? { ...q, step: { ...q.step, helper: m.hub.useCaseHelper } } : q));
}

/**
 * The steps this cohort never sees but ANOTHER cohort does — so the blob can
 * record why each is empty.
 *
 * Derived from the union of the cohorts rather than from `ONBOARDING_STEPS`,
 * which still carries `role`. Role is not skipped for anyone; it is simply no
 * longer a question, and calling that "skipped" would put a reason next to a
 * field nobody was ever going to be asked about.
 */
export function skippedQuestions(cohort: OnboardingCohort): WizardQuestionKey[] {
  const wanted: readonly OnboardingStep[] = ONBOARDING_COHORTS[cohort];
  const askable = new Set<OnboardingStep>(Object.values(ONBOARDING_COHORTS).flat());
  return ONBOARDING_STEPS.filter(
    (s): s is WizardQuestionKey => askable.has(s) && !wanted.includes(s),
  );
}

/** Interpolate `{key}` placeholders — the same convention the renderer uses. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? String(values[key]) : match,
  );
}

/**
 * The wizard's screen index as a URL search string — `?step=1` for the first
 * question, counting exactly like the on-screen "Pregunta 1 de N", with the
 * screen that creates the first form as the final step. The same URL shape the Dapta adminpanel
 * gives ITS onboarding, so one GTM history trigger reads both products' funnels
 * the same way.
 *
 * 1-based on purpose: the URL is read by people and by marketing tooling, and
 * "?step=0" would make every funnel chart look off by one from the copy.
 */
export function stepParam(index: number): string {
  return `?step=${index + 1}`;
}

/**
 * The inverse: a `?step=` search string back to a screen index, clamped to the
 * screens that exist. Garbage, absence, and out-of-range values all land on a
 * REAL screen rather than throwing or rendering past the template picker —
 * the URL is user-editable input, not state we control.
 */
export function stepIndexFromSearch(search: string, totalScreens: number): number {
  const raw = new URLSearchParams(search).get('step');
  const step = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(step)) return 0;
  return Math.min(Math.max(step, 1), Math.max(totalScreens, 1)) - 1;
}
