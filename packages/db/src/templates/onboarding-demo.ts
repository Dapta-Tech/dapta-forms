/**
 * ONBOARDING DEMO TEMPLATES: the draft form dForms builds, by code and without
 * a model, the moment a person finishes the first-run wizard choosing Dapti.
 *
 * One template per use case the wizard asks about (`other` reuses the leads
 * one), each in Spanish and English with the same tone, so the demo is born in
 * the language of the interface. They are the four configs Josue approved on
 * 2026-12-09, with three changes: no redirect (an onboarding demo must not
 * send its first visitor away), the images and the "Your logo" sample served
 * from dForms' own bank (`apps/web/public/onboarding-demo/`) instead of
 * Unsplash and placehold.co, and an English version of each.
 *
 * VERSIONED: `ONBOARDING_DEMO_VERSION` names this set of configs. Bump it when
 * a template changes in a way someone reading old demos would need to tell
 * apart (the number is not stored in the form; it rides the server's event).
 *
 * The images are ABSOLUTE URLs built at runtime from the app's public origin
 * (`PUBLIC_APP_URL` in the API), never baked into a build: the same image has
 * to load on the public form, inside an embed on someone else's site, in a
 * session replay and in the builder. Without an origin (a bare fork with no
 * `PUBLIC_APP_URL`) the demo is built without images, rather than with links
 * that resolve against whatever host happens to render them.
 *
 * Like the wizard's other templates, the config never crosses the wire: the API
 * resolves the use case here, so no client can hand it a config.
 */
import type { FormConfig, OnboardingUseCase } from '@quill/types';

type FormStep = FormConfig['steps'][number];

/** The version of this set of templates. */
export const ONBOARDING_DEMO_VERSION = 1;

/** Where the bank lives, under the web app's public origin. */
export const ONBOARDING_DEMO_ASSET_DIR = '/onboarding-demo';

export const ONBOARDING_DEMO_TEMPLATE_IDS = ['leads', 'feedback', 'event', 'applications'] as const;
export type OnboardingDemoTemplateId = (typeof ONBOARDING_DEMO_TEMPLATE_IDS)[number];

export type OnboardingDemoLocale = 'es' | 'en';

/** Which template a wizard use case gets. `other` and no answer get leads. */
export function onboardingDemoTemplateFor(
  useCase: OnboardingUseCase | null | undefined,
): OnboardingDemoTemplateId {
  switch (useCase) {
    case 'feedback':
      return 'feedback';
    case 'event':
      return 'event';
    case 'application':
      return 'applications';
    default:
      return 'leads';
  }
}

/**
 * The public origin the bank is served from, or null when there is none to
 * trust: unset, not http(s), or not a URL. A path on it is kept (a deployment
 * behind a prefix), a trailing slash is not.
 */
export function onboardingDemoAssetBase(appUrl: string | null | undefined): string | null {
  const raw = appUrl?.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}${ONBOARDING_DEMO_ASSET_DIR}`;
}

/** An image of the bank, or undefined without an origin. */
type Asset = (file: string) => string | undefined;

function assetsAt(base: string | null): Asset {
  return (file) => (base ? `${base}/${file}` : undefined);
}

/** The look every demo shares; each template sets its own colours and image. */
function branding(
  asset: Asset,
  locale: OnboardingDemoLocale,
  look: {
    background: string;
    foreground: string;
    primaryColor: string;
    fontFamily: NonNullable<FormConfig['branding']>['fontFamily'];
    radius: NonNullable<FormConfig['branding']>['radius'];
    transition: NonNullable<FormConfig['branding']>['transition'];
    progressStyle: NonNullable<FormConfig['branding']>['progressStyle'];
    image: string;
    overlay: number;
  },
): NonNullable<FormConfig['branding']> {
  const logo = asset(`logo-${locale}.png`);
  const image = asset(look.image);
  return {
    ...(logo ? { logo, logoSize: 'md' as const, logoPosition: 'center' as const } : {}),
    radius: look.radius,
    background: look.background,
    fontFamily: look.fontFamily,
    foreground: look.foreground,
    transition: look.transition,
    buttonStyle: 'solid',
    contentAlign: 'center',
    primaryColor: look.primaryColor,
    progressStyle: look.progressStyle,
    ...(image
      ? { backgroundImage: image, backgroundStyle: 'image' as const, backgroundOverlay: look.overlay }
      : {}),
  };
}

/** The cover's logo, the same sample as the form's. */
function coverLogo(asset: Asset, locale: OnboardingDemoLocale): { logo?: string } {
  const logo = asset(`logo-${locale}.png`);
  return logo ? { logo } : {};
}

/**
 * Options that show a picture: without the bank they lose the picture and the
 * step stops asking for icons, so it renders as plain cards with their labels.
 */
function pictureOptions(
  asset: Asset,
  options: ReadonlyArray<{ image: string; label: string; value: string }>,
): Pick<FormStep, 'options' | 'showIcons'> {
  const withImages = options.every((o) => asset(o.image) !== undefined);
  return {
    options: options.map((o) => ({
      ...(withImages ? { icon: asset(o.image) } : {}),
      label: o.label,
      value: o.value,
    })),
    showIcons: withImages,
  };
}

// --- Leads -------------------------------------------------------------------

const LEADS = {
  es: {
    title: 'Diagnóstico de crecimiento',
    cover: {
      eyebrow: 'Diagnóstico gratis',
      headline: '¿Listo para conseguir más clientes?',
      subheadline: 'Responde 6 preguntas y te mostramos qué plan encaja con tu negocio.',
      ctaText: 'Empezar',
      bannerText: '🎁 Diagnóstico gratis para las primeras 20 empresas este mes',
      trustBadge: '⏱️ Toma menos de 1 minuto',
    },
    keys: { need: 'servicio', team: 'equipo', budget: 'presupuesto', urgency: 'urgencia', name: 'nombre', email: 'email', phone: 'telefono', reveal: 'analizando', group: 'contacto' },
    need: {
      question: '¿Qué necesitas resolver primero?',
      helper: 'Elige la que más te duele hoy.',
      options: [
        ['🎯', 'Conseguir más leads', 'mas_leads', 3],
        ['🔍', 'Calificar mejor', 'calificar', 3],
        ['🤝', 'Cerrar más ventas', 'cerrar', 2],
        ['⚙️', 'Automatizar seguimiento', 'automatizar', 2],
      ],
    },
    team: {
      question: '¿Cuántas personas hay en tu equipo comercial?',
      options: [
        ['🙋', 'Solo yo', 'solo', 1],
        ['👥', '2 a 5', '2_5', 2],
        ['🏢', '6 a 20', '6_20', 3],
        ['🏙️', 'Más de 20', 'mas_20', 4],
      ],
    },
    budget: { question: '¿Cuánto inviertes al mes en marketing?', helper: 'En USD. Un estimado está bien.' },
    urgency: {
      question: '¿Para cuándo quieres ver resultados?',
      options: [
        ['Este mes', 'este_mes', 3],
        ['En 1 a 3 meses', '1_3_meses', 2],
        ['Solo estoy explorando', 'explorando', 0],
      ],
    },
    name: '¿Cómo te llamas?',
    email: '¿A qué correo te enviamos tu diagnóstico?',
    phone: { question: '¿Y tu WhatsApp?', helper: 'Solo para enviarte el plan.', country: 'CO' },
    reveal: { headline: 'Armando tu diagnóstico…', subtitle: 'Comparamos tus respuestas con 500 empresas como la tuya.' },
    outcomes: {
      low: { id: 'explorando', label: 'Explorando', message: '🙌 Gracias. Te enviamos por correo una guía para dar el primer paso.' },
      high: { id: 'listo', label: 'Listo para crecer', message: '🔥 Tu negocio está listo para escalar. Te escribimos hoy mismo con tu plan.' },
    },
  },
  en: {
    title: 'Growth assessment',
    cover: {
      eyebrow: 'Free assessment',
      headline: 'Ready to win more customers?',
      subheadline: 'Answer 6 questions and we will show you which plan fits your business.',
      ctaText: 'Get started',
      bannerText: '🎁 Free assessment for the first 20 companies this month',
      trustBadge: '⏱️ Takes less than 1 minute',
    },
    keys: { need: 'need', team: 'team', budget: 'budget', urgency: 'urgency', name: 'name', email: 'email', phone: 'phone', reveal: 'analyzing', group: 'contact' },
    need: {
      question: 'What do you need to solve first?',
      helper: 'Pick the one that hurts the most today.',
      options: [
        ['🎯', 'Get more leads', 'more_leads', 3],
        ['🔍', 'Qualify better', 'qualify', 3],
        ['🤝', 'Close more deals', 'close', 2],
        ['⚙️', 'Automate follow-up', 'automate', 2],
      ],
    },
    team: {
      question: 'How many people are on your sales team?',
      options: [
        ['🙋', 'Just me', 'just_me', 1],
        ['👥', '2 to 5', '2_5', 2],
        ['🏢', '6 to 20', '6_20', 3],
        ['🏙️', 'More than 20', 'over_20', 4],
      ],
    },
    budget: { question: 'How much do you invest in marketing each month?', helper: 'In USD. An estimate is fine.' },
    urgency: {
      question: 'When do you want to see results?',
      options: [
        ['This month', 'this_month', 3],
        ['In 1 to 3 months', '1_3_months', 2],
        ['Just exploring', 'exploring', 0],
      ],
    },
    name: 'What is your name?',
    email: 'Which email should we send your assessment to?',
    phone: { question: 'And your WhatsApp?', helper: 'Only to send you the plan.', country: 'US' },
    reveal: { headline: 'Building your assessment…', subtitle: 'We are comparing your answers with 500 companies like yours.' },
    outcomes: {
      low: { id: 'exploring', label: 'Exploring', message: '🙌 Thanks. We emailed you a guide to take the first step.' },
      high: { id: 'ready', label: 'Ready to grow', message: '🔥 Your business is ready to scale. We will reach out today with your plan.' },
    },
  },
} as const;

function leads(locale: OnboardingDemoLocale, asset: Asset): FormConfig {
  const c = LEADS[locale];
  return {
    version: 1,
    language: locale,
    title: c.title,
    layout: 'slides',
    scoring: { enabled: true },
    branding: branding(asset, locale, {
      background: '#FFFFFF',
      foreground: '#111111',
      primaryColor: '#16A34A',
      fontFamily: 'dm-sans',
      radius: 'round',
      transition: 'slide',
      progressStyle: 'bar',
      image: 'leads-bg.jpg',
      overlay: 82,
    }),
    cover: {
      ...coverLogo(asset, locale),
      enabled: true,
      ...c.cover,
      bannerSize: 'sm',
      bannerColor: '#16A34A',
      bannerScope: 'cover',
      bannerTextColor: '#FFFFFF',
    },
    steps: [
      {
        key: c.keys.need,
        type: 'multiple_choice',
        question: c.need.question,
        helper: c.need.helper,
        required: true,
        flowGroup: 'qualification',
        showIcons: true,
        optionLayout: 'cards',
        selectionMode: 'single',
        options: c.need.options.map(([icon, label, value, points]) => ({ icon, label, value, points })),
      },
      {
        key: c.keys.team,
        type: 'multiple_choice',
        question: c.team.question,
        required: true,
        flowGroup: 'qualification',
        showIcons: true,
        optionLayout: 'cards',
        selectionMode: 'single',
        options: c.team.options.map(([icon, label, value, points]) => ({ icon, label, value, points })),
      },
      {
        key: c.keys.budget,
        type: 'slider',
        question: c.budget.question,
        helper: c.budget.helper,
        required: true,
        flowGroup: 'qualification',
        min: 0,
        max: 10000,
        step: 500,
        default: 2000,
        sliderScoring: [
          { min: 0, max: 999, points: 0 },
          { min: 1000, max: 4999, points: 2 },
          { min: 5000, max: 10000, points: 4 },
        ],
      },
      {
        key: c.keys.urgency,
        type: 'multiple_choice',
        question: c.urgency.question,
        required: true,
        flowGroup: 'qualification',
        selectionMode: 'single',
        options: c.urgency.options.map(([label, value, points]) => ({ label, value, points })),
      },
      { key: c.keys.name, type: 'name', question: c.name, required: true, flowGroup: 'lead_capture', screenGroup: c.keys.group },
      {
        key: c.keys.email,
        type: 'email',
        question: c.email,
        required: true,
        flowGroup: 'lead_capture',
        screenGroup: c.keys.group,
        corporateEmailOnly: false,
      },
      {
        key: c.keys.phone,
        type: 'phone',
        question: c.phone.question,
        helper: c.phone.helper,
        required: false,
        flowGroup: 'lead_capture',
        screenGroup: c.keys.group,
        phoneDefaultCountry: c.phone.country,
      },
      {
        key: c.keys.reveal,
        type: 'reveal',
        flowGroup: 'qualification',
        reveal: {
          loader: 'bar',
          headline: c.reveal.headline,
          subtitle: c.reveal.subtitle,
          textSize: 'lg',
          durationMs: 3500,
          loaderSize: 'md',
          accentBackground: true,
        },
      },
    ],
    outcomes: [
      { ...c.outcomes.low, minScore: 0, maxScore: 8 },
      { ...c.outcomes.high, minScore: 9, maxScore: 100 },
    ],
  };
}

// --- Feedback ----------------------------------------------------------------

const FEEDBACK = {
  es: {
    title: '¿Cómo te fue con nosotros?',
    cover: {
      eyebrow: 'Tu opinión cuenta',
      headline: '¿Cómo fue tu experiencia?',
      subheadline: '4 preguntas rápidas. Leemos cada respuesta.',
      ctaText: 'Responder',
      trustBadge: '⏱️ 30 segundos',
    },
    keys: { satisfaction: 'satisfaccion', liked: 'gusto', nps: 'nps', improve: 'mejorar', email: 'email' },
    satisfaction: {
      question: '¿Qué tan satisfecho quedaste?',
      options: [
        ['😡', 'Muy mal', 'muy_mal'],
        ['😕', 'Mal', 'mal'],
        ['😐', 'Normal', 'normal'],
        ['🙂', 'Bien', 'bien'],
        ['😍', 'Excelente', 'excelente'],
      ],
    },
    liked: {
      question: '¿Qué fue lo que más te gustó?',
      helper: 'Puedes elegir varias.',
      options: [
        { image: 'feedback-food.jpg', label: 'La comida', value: 'comida' },
        { image: 'feedback-coffee.jpg', label: 'El café', value: 'cafe' },
        { image: 'feedback-place.jpg', label: 'El lugar', value: 'lugar' },
        { image: 'feedback-service.jpg', label: 'La atención', value: 'atencion' },
      ],
    },
    nps: 'Del 0 al 10, ¿qué tan probable es que nos recomiendes?',
    improve: { question: '¿Qué podemos hacer mejor?', placeholder: 'Cuéntanos con confianza…' },
    email: { question: '¿Te escribimos si queremos saber más?', helper: 'Opcional. Nunca te enviamos spam.' },
    ending: {
      headline: '¡Gracias! 🧡',
      body: 'Tu respuesta llega directo al equipo. Te mandamos un cupón del 10% para tu próxima visita.',
    },
  },
  en: {
    title: 'How did we do?',
    cover: {
      eyebrow: 'Your opinion matters',
      headline: 'How was your experience?',
      subheadline: '4 quick questions. We read every answer.',
      ctaText: 'Answer',
      trustBadge: '⏱️ 30 seconds',
    },
    keys: { satisfaction: 'satisfaction', liked: 'liked', nps: 'nps', improve: 'improve', email: 'email' },
    satisfaction: {
      question: 'How satisfied were you?',
      options: [
        ['😡', 'Very bad', 'very_bad'],
        ['😕', 'Bad', 'bad'],
        ['😐', 'Okay', 'okay'],
        ['🙂', 'Good', 'good'],
        ['😍', 'Excellent', 'excellent'],
      ],
    },
    liked: {
      question: 'What did you like the most?',
      helper: 'You can pick more than one.',
      options: [
        { image: 'feedback-food.jpg', label: 'The food', value: 'food' },
        { image: 'feedback-coffee.jpg', label: 'The coffee', value: 'coffee' },
        { image: 'feedback-place.jpg', label: 'The place', value: 'place' },
        { image: 'feedback-service.jpg', label: 'The service', value: 'service' },
      ],
    },
    nps: 'From 0 to 10, how likely are you to recommend us?',
    improve: { question: 'What could we do better?', placeholder: 'Be honest with us…' },
    email: { question: 'Can we write to you if we want to know more?', helper: 'Optional. We never send spam.' },
    ending: {
      headline: 'Thank you! 🧡',
      body: 'Your answer goes straight to the team. We are sending you a 10% coupon for your next visit.',
    },
  },
} as const;

function feedback(locale: OnboardingDemoLocale, asset: Asset): FormConfig {
  const c = FEEDBACK[locale];
  return {
    version: 1,
    language: locale,
    title: c.title,
    layout: 'slides',
    branding: branding(asset, locale, {
      background: '#FFFBF5',
      foreground: '#1C1917',
      primaryColor: '#F97316',
      fontFamily: 'manrope',
      radius: 'round',
      transition: 'fade',
      progressStyle: 'dots',
      image: 'feedback-bg.jpg',
      overlay: 85,
    }),
    cover: { ...coverLogo(asset, locale), enabled: true, ...c.cover },
    steps: [
      {
        key: c.keys.satisfaction,
        type: 'multiple_choice',
        question: c.satisfaction.question,
        required: true,
        flowGroup: 'qualification',
        showIcons: true,
        optionLayout: 'cards',
        selectionMode: 'single',
        options: c.satisfaction.options.map(([icon, label, value]) => ({ icon, label, value })),
      },
      {
        key: c.keys.liked,
        type: 'multiple_choice',
        question: c.liked.question,
        helper: c.liked.helper,
        required: false,
        flowGroup: 'qualification',
        optionLayout: 'cards',
        selectionMode: 'multiple',
        ...pictureOptions(asset, c.liked.options),
      },
      {
        key: c.keys.nps,
        type: 'slider',
        question: c.nps,
        required: true,
        flowGroup: 'qualification',
        min: 0,
        max: 10,
        step: 1,
        default: 8,
      },
      {
        key: c.keys.improve,
        type: 'textarea',
        question: c.improve.question,
        placeholder: c.improve.placeholder,
        required: false,
        flowGroup: 'qualification',
        maxChars: 1000,
      },
      {
        key: c.keys.email,
        type: 'email',
        question: c.email.question,
        helper: c.email.helper,
        required: false,
        flowGroup: 'lead_capture',
      },
    ],
    ending: { ...c.ending },
  };
}

// --- Event -------------------------------------------------------------------

const EVENT = {
  es: {
    title: 'Growth Summit 2027',
    cover: {
      badge: 'Entrada gratis',
      eyebrow: 'Bogotá · 20 de febrero',
      headline: 'Growth Summit 2027',
      subheadline: 'Un día con quienes están creciendo más rápido en LATAM. Reserva tu cupo en 1 minuto.',
      ctaText: 'Reservar mi cupo',
      bannerText: '🎟️ Quedan 48 cupos · Cierra el 15 de enero',
      trustBadge: '⭐ 1.200 asistentes el año pasado',
    },
    keys: { name: 'nombre', email: 'email', sessions: 'sesiones', role: 'rol', food: 'comida', reveal: 'reservando', group: 'datos' },
    name: '¿Cómo te llamas?',
    email: '¿A qué correo te enviamos tu entrada?',
    sessions: {
      question: '¿A qué sesiones quieres ir?',
      helper: 'Elige todas las que quieras.',
      options: [
        { image: 'event-ai-sales.jpg', label: 'Ventas con IA', value: 'ventas_ia' },
        { image: 'event-content.jpg', label: 'Marketing de contenido', value: 'contenido' },
        { image: 'event-product.jpg', label: 'Producto y datos', value: 'producto' },
        { image: 'event-networking.jpg', label: 'Networking', value: 'networking' },
      ],
    },
    role: {
      question: '¿Cuál es tu rol?',
      options: [
        ['Fundador o CEO', 'fundador'],
        ['Ventas', 'ventas'],
        ['Marketing', 'marketing'],
        ['Producto', 'producto'],
        ['Otro', 'otro'],
      ],
    },
    food: {
      question: '¿Tienes alguna preferencia de comida?',
      options: [
        ['🍽️', 'Sin preferencia', 'ninguna'],
        ['🥗', 'Vegetariana', 'vegetariana'],
        ['🌱', 'Vegana', 'vegana'],
        ['🌾', 'Sin gluten', 'sin_gluten'],
      ],
    },
    reveal: { headline: 'Reservando tu cupo…', subtitle: 'Tu entrada llega a tu correo en un minuto.' },
    ending: {
      headline: '🎉 ¡Tu cupo está reservado!',
      body: 'Te enviamos la entrada y el calendario. Nos vemos el 20 de febrero.',
    },
  },
  en: {
    title: 'Growth Summit 2027',
    cover: {
      badge: 'Free entry',
      eyebrow: 'Bogotá · February 20',
      headline: 'Growth Summit 2027',
      subheadline: 'A day with the people growing fastest in LATAM. Save your spot in 1 minute.',
      ctaText: 'Save my spot',
      bannerText: '🎟️ 48 spots left · Closes January 15',
      trustBadge: '⭐ 1,200 attendees last year',
    },
    keys: { name: 'name', email: 'email', sessions: 'sessions', role: 'role', food: 'food', reveal: 'saving', group: 'details' },
    name: 'What is your name?',
    email: 'Which email should we send your ticket to?',
    sessions: {
      question: 'Which sessions do you want to attend?',
      helper: 'Pick as many as you like.',
      options: [
        { image: 'event-ai-sales.jpg', label: 'Sales with AI', value: 'ai_sales' },
        { image: 'event-content.jpg', label: 'Content marketing', value: 'content' },
        { image: 'event-product.jpg', label: 'Product and data', value: 'product' },
        { image: 'event-networking.jpg', label: 'Networking', value: 'networking' },
      ],
    },
    role: {
      question: 'What is your role?',
      options: [
        ['Founder or CEO', 'founder'],
        ['Sales', 'sales'],
        ['Marketing', 'marketing'],
        ['Product', 'product'],
        ['Other', 'other'],
      ],
    },
    food: {
      question: 'Do you have any food preference?',
      options: [
        ['🍽️', 'No preference', 'none'],
        ['🥗', 'Vegetarian', 'vegetarian'],
        ['🌱', 'Vegan', 'vegan'],
        ['🌾', 'Gluten free', 'gluten_free'],
      ],
    },
    reveal: { headline: 'Saving your spot…', subtitle: 'Your ticket will reach your inbox in a minute.' },
    ending: {
      headline: '🎉 Your spot is saved!',
      body: 'We sent you the ticket and the schedule. See you on February 20.',
    },
  },
} as const;

function event(locale: OnboardingDemoLocale, asset: Asset): FormConfig {
  const c = EVENT[locale];
  return {
    version: 1,
    language: locale,
    title: c.title,
    layout: 'slides',
    branding: branding(asset, locale, {
      background: '#0F0A1E',
      foreground: '#FFFFFF',
      primaryColor: '#7C3AED',
      fontFamily: 'space-grotesk',
      radius: 'soft',
      transition: 'slide',
      progressStyle: 'steps',
      image: 'event-bg.jpg',
      overlay: 70,
    }),
    cover: {
      ...coverLogo(asset, locale),
      enabled: true,
      ...c.cover,
      bannerSize: 'sm',
      bannerColor: '#7C3AED',
      bannerScope: 'form',
      bannerTextColor: '#FFFFFF',
    },
    steps: [
      { key: c.keys.name, type: 'name', question: c.name, required: true, flowGroup: 'lead_capture', screenGroup: c.keys.group },
      { key: c.keys.email, type: 'email', question: c.email, required: true, flowGroup: 'lead_capture', screenGroup: c.keys.group },
      {
        key: c.keys.sessions,
        type: 'multiple_choice',
        question: c.sessions.question,
        helper: c.sessions.helper,
        required: true,
        flowGroup: 'qualification',
        optionLayout: 'cards',
        selectionMode: 'multiple',
        ...pictureOptions(asset, c.sessions.options),
      },
      {
        key: c.keys.role,
        type: 'dropdown',
        question: c.role.question,
        required: true,
        flowGroup: 'qualification',
        options: c.role.options.map(([label, value]) => ({ label, value })),
      },
      {
        key: c.keys.food,
        type: 'multiple_choice',
        question: c.food.question,
        required: true,
        flowGroup: 'qualification',
        showIcons: true,
        optionLayout: 'cards',
        selectionMode: 'single',
        options: c.food.options.map(([icon, label, value]) => ({ icon, label, value })),
      },
      {
        key: c.keys.reveal,
        type: 'reveal',
        flowGroup: 'qualification',
        reveal: {
          loader: 'spinner',
          headline: c.reveal.headline,
          subtitle: c.reveal.subtitle,
          textSize: 'lg',
          durationMs: 3000,
          loaderSize: 'md',
          accentBackground: true,
        },
      },
    ],
    ending: { ...c.ending },
  };
}

// --- Applications ------------------------------------------------------------

const APPLICATIONS = {
  es: {
    title: 'Trabaja con nosotros',
    cover: {
      eyebrow: 'Estamos contratando',
      headline: 'Ven a construir con nosotros',
      subheadline: 'Equipo 100% remoto. Postula en 3 minutos y te respondemos en menos de una semana.',
      ctaText: 'Postularme',
      trustBadge: '🌎 Trabajo remoto desde LATAM',
    },
    keys: { area: 'area', experience: 'experiencia', name: 'nombre', email: 'email', link: 'linkedin', cv: 'cv', why: 'porque', reveal: 'revisando', group: 'contacto' },
    area: {
      question: '¿A qué área quieres entrar?',
      options: [
        ['💻', 'Ingeniería', 'ingenieria'],
        ['🎨', 'Diseño', 'diseno'],
        ['📈', 'Ventas', 'ventas'],
        ['💬', 'Atención al cliente', 'soporte'],
      ],
    },
    experience: '¿Cuántos años de experiencia tienes en esa área?',
    name: '¿Cómo te llamas?',
    email: '¿Tu correo?',
    link: '¿Tu LinkedIn o portafolio?',
    cv: { question: 'Sube tu hoja de vida', helper: 'PDF, hasta 10 MB.' },
    why: { question: '¿Por qué quieres trabajar con nosotros?', placeholder: 'Dos o tres líneas están bien.' },
    reveal: { headline: 'Enviando tu postulación…', subtitle: 'Una persona del equipo la va a leer.' },
    outcomes: {
      low: { id: 'junior', label: 'En desarrollo', message: '🙌 ¡Gracias por postularte! Guardamos tu perfil para las próximas vacantes.' },
      high: { id: 'fuerte', label: 'Perfil fuerte', message: '🚀 ¡Gracias! Tu perfil encaja con lo que buscamos. Te escribimos esta semana.' },
    },
  },
  en: {
    title: 'Work with us',
    cover: {
      eyebrow: 'We are hiring',
      headline: 'Come build with us',
      subheadline: '100% remote team. Apply in 3 minutes and hear back from us in less than a week.',
      ctaText: 'Apply',
      trustBadge: '🌎 Remote work from LATAM',
    },
    keys: { area: 'area', experience: 'experience', name: 'name', email: 'email', link: 'linkedin', cv: 'resume', why: 'why', reveal: 'sending', group: 'contact' },
    area: {
      question: 'Which area do you want to join?',
      options: [
        ['💻', 'Engineering', 'engineering'],
        ['🎨', 'Design', 'design'],
        ['📈', 'Sales', 'sales'],
        ['💬', 'Customer support', 'support'],
      ],
    },
    experience: 'How many years of experience do you have in that area?',
    name: 'What is your name?',
    email: 'Your email?',
    link: 'Your LinkedIn or portfolio?',
    cv: { question: 'Upload your resume', helper: 'PDF, up to 10 MB.' },
    why: { question: 'Why do you want to work with us?', placeholder: 'Two or three lines are fine.' },
    reveal: { headline: 'Sending your application…', subtitle: 'Someone on the team is going to read it.' },
    outcomes: {
      low: { id: 'growing', label: 'Growing', message: '🙌 Thanks for applying! We will keep your profile for upcoming openings.' },
      high: { id: 'strong', label: 'Strong profile', message: '🚀 Thank you! Your profile fits what we are looking for. We will write to you this week.' },
    },
  },
} as const;

function applications(locale: OnboardingDemoLocale, asset: Asset): FormConfig {
  const c = APPLICATIONS[locale];
  return {
    version: 1,
    language: locale,
    title: c.title,
    layout: 'slides',
    scoring: { enabled: true },
    branding: branding(asset, locale, {
      background: '#F8FAFC',
      foreground: '#0F172A',
      primaryColor: '#2563EB',
      fontFamily: 'inter',
      radius: 'round',
      transition: 'slide',
      progressStyle: 'bar',
      image: 'applications-bg.jpg',
      overlay: 80,
    }),
    cover: { ...coverLogo(asset, locale), enabled: true, ...c.cover },
    steps: [
      {
        key: c.keys.area,
        type: 'multiple_choice',
        question: c.area.question,
        required: true,
        flowGroup: 'qualification',
        showIcons: true,
        optionLayout: 'cards',
        selectionMode: 'single',
        options: c.area.options.map(([icon, label, value]) => ({ icon, label, value, points: 1 })),
      },
      {
        key: c.keys.experience,
        type: 'slider',
        question: c.experience,
        required: true,
        flowGroup: 'qualification',
        min: 0,
        max: 15,
        step: 1,
        default: 3,
        sliderScoring: [
          { min: 0, max: 1, points: 0 },
          { min: 2, max: 4, points: 2 },
          { min: 5, max: 15, points: 4 },
        ],
      },
      { key: c.keys.name, type: 'name', question: c.name, required: true, flowGroup: 'lead_capture', screenGroup: c.keys.group },
      { key: c.keys.email, type: 'email', question: c.email, required: true, flowGroup: 'lead_capture', screenGroup: c.keys.group },
      { key: c.keys.link, type: 'url', question: c.link, placeholder: 'https://', required: false, flowGroup: 'qualification' },
      {
        key: c.keys.cv,
        type: 'file',
        question: c.cv.question,
        helper: c.cv.helper,
        required: true,
        flowGroup: 'qualification',
        maxSizeMb: 10,
        allowedTypes: ['pdf'],
      },
      {
        key: c.keys.why,
        type: 'textarea',
        question: c.why.question,
        placeholder: c.why.placeholder,
        required: false,
        flowGroup: 'qualification',
        maxChars: 800,
      },
      {
        key: c.keys.reveal,
        type: 'reveal',
        flowGroup: 'qualification',
        reveal: {
          loader: 'bar',
          headline: c.reveal.headline,
          subtitle: c.reveal.subtitle,
          textSize: 'lg',
          durationMs: 3000,
          loaderSize: 'md',
          accentBackground: true,
        },
      },
    ],
    outcomes: [
      { ...c.outcomes.low, minScore: 0, maxScore: 3 },
      { ...c.outcomes.high, minScore: 4, maxScore: 100 },
    ],
  };
}

const BUILDERS: Readonly<
  Record<OnboardingDemoTemplateId, (locale: OnboardingDemoLocale, asset: Asset) => FormConfig>
> = { leads, feedback, event, applications };

/** The prefix every demo's name carries, so it reads as a demo in the forms list. */
const DEMO_PREFIX = 'Demo: ';

export interface OnboardingDemo {
  template: OnboardingDemoTemplateId;
  /** The form's name in the list and the builder: "Demo: " and the form's title. */
  name: string;
  config: FormConfig;
}

/**
 * The demo for a use case, in a language, with its images on `appUrl` (the
 * app's public origin; without one, no images). Pure: a fresh config per call.
 */
export function buildOnboardingDemo(input: {
  useCase: OnboardingUseCase | null | undefined;
  locale: OnboardingDemoLocale;
  appUrl: string | null | undefined;
}): OnboardingDemo {
  const template = onboardingDemoTemplateFor(input.useCase);
  const config = BUILDERS[template](input.locale, assetsAt(onboardingDemoAssetBase(input.appUrl)));
  return { template, name: `${DEMO_PREFIX}${config.title ?? ''}`.trim(), config };
}
