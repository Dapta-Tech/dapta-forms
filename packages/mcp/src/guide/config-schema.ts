import { formConfigSchema } from '@quill/types';
import { zodToJsonSchema } from 'zod-to-json-schema';

/**
 * Config fields the editor has no control for, as dot paths (`[]` = every item
 * of an array). With an API key the API refuses them (`UNSUPPORTED_FIELD`),
 * because a form an agent saves with one of them is a form a person can no
 * longer edit in full. The JSON Schema in the skill and in the MCP guide
 * leaves them out, so an agent that validates against it never sends one in
 * the first place.
 *
 * The list is the API spec's, from the research on fields without a control.
 * Webhook `signatureHeader` and `timeoutMs` live under the webhook variant of
 * `destinations[]`; the last three are the legacy single-reveal fields that
 * `reveal` steps replaced.
 */
export const UNSUPPORTED_CONFIG_FIELDS = [
  'outcomes.[].booking',
  'steps.[].buttonText',
  'steps.[].sliderUnitLabel',
  'steps.[].reveal.subtitleTemplate',
  'steps.[].reveal.enabled',
  'steps.[].scheduler.prefill',
  'steps.[].flowGroup',
  'branding.clientLogos',
  'destinations.[].settings.signatureHeader',
  'destinations.[].settings.timeoutMs',
  'reveal',
  'revealAfterStep',
  'steps.[].triggersReveal',
] as const;

type JsonSchema = Record<string, unknown>;

/**
 * Destination kinds the editor has no card for yet. Their variant is left out
 * of `destinations[]`, so an agent that validates against the schema never
 * builds one. Empty: every destination kind has its card (HighLevel's came
 * with its Connections card and its form card).
 */
export const HIDDEN_DESTINATION_TYPES: readonly string[] = [];

/**
 * Destination kinds whose `events` has no control in the editor yet. Left out
 * of those variants; the API refuses it from an agent (`strict-config.ts`).
 * None today: the webhook has its trigger, and HubSpot and Salesforce their
 * "send partial responses too" switch. HighLevel's variant is hidden whole.
 */
export const EVENTS_WITHOUT_CONTROL: readonly string[] = [];

/**
 * Of those fields, the ones the editor writes itself, with the only value the
 * API accepts for each. Every step the builder makes carries them and so does
 * every config the API answers with, so a config read and sent straight back
 * must validate. The schema keeps them, pinned to that value, instead of
 * dropping them; any other value still fails, as it does at the API.
 */
export const EDITOR_DEFAULT_FIELDS: Partial<Record<(typeof UNSUPPORTED_CONFIG_FIELDS)[number], JsonSchema>> = {
  'steps.[].flowGroup': {
    type: 'string',
    enum: ['qualification', 'lead_capture'],
    description:
      'Derived from the step type: lead_capture for name, email and phone, qualification for every other type. Leave it out on a new step; on a step you read, send back what it carries.',
  },
  'steps.[].buttonText': {
    const: 'Continue',
    description: 'The editor default on a message step. Leave it out, or send back "Continue" as read.',
  },
  'steps.[].reveal.enabled': {
    const: true,
    description: 'The editor default on a reveal step. Leave it out, or send back true as read.',
  },
  'steps.[].scheduler.prefill': {
    const: true,
    description: 'The editor default on a scheduler step. Leave it out, or send back true as read.',
  },
};

/**
 * Of those fields, the ones a form can already carry without the agent adding
 * them: a template seeds `sliderUnitLabel` on its sliders and the brand kit
 * writes `branding.clientLogos`. The API takes them back when they equal what
 * the form stores, and refuses a new or changed value, which a JSON Schema
 * cannot tell apart. The schema keeps their shape, so a config read and sent
 * straight back validates, and says in `description` not to add or change them.
 */
export const KEPT_AS_READ_FIELDS: Partial<Record<(typeof UNSUPPORTED_CONFIG_FIELDS)[number], string>> = {
  'steps.[].sliderUnitLabel':
    'Only as read: a form made from a template may carry it. Accepted only as read, unchanged: adding or changing it is refused (UNSUPPORTED_FIELD).',
  'branding.clientLogos':
    'Only as read: the brand kit writes it. Accepted only as read, unchanged: adding or changing it is refused (UNSUPPORTED_FIELD).',
};

/**
 * Descriptions the generated schema gets on top of the zod contract, for the
 * fields an agent cannot guess from their shape. A condition's `field` takes a
 * step key, or the reserved `@score`, which nothing in the shape would reveal.
 */
const CONDITION_FIELD_DESCRIPTION =
  'The step key whose answer the condition reads, or "@score": the running score of the steps shown before this one, not counting this step (only the ops gt, lt, eq and between apply to it). A step gated by "@score" goes after the last scored question.';

export const FIELD_DESCRIPTIONS: Record<string, string> = {
  'steps.[].showWhen.field': CONDITION_FIELD_DESCRIPTION,
  'steps.[].hideWhen.field': CONDITION_FIELD_DESCRIPTION,
  'branding.showHeader':
    'Only read by layout "vertical". false hides the header above the form (the logo, or the form name when there is no logo) on the form and on the reveal and submitting screens. Absent or true shows it. Ignored by layout "slides".',
  'branding.progressStyle':
    'On layout "slides": bar, dots, steps or none. On layout "vertical" only two looks exist: none hides the bar and the "X of N answered" counter; any other value shows both.',
  'steps.[].width':
    'One page layout only (layout "vertical"). "half" puts two consecutive half steps side by side from 400 px wide (so they also pair inside a typical 400 to 600 px embed); they stack below that. Only text, email, phone, url and dropdown steps can be half; on any other type, on a half step with no half neighbour, and on the slides layout it renders full width. Absent = "full".',
  'steps.[].fieldLabels':
    'name steps on the one page layout only: a visible label above each input, keyed by the sub-field key (firstname, lastname unless fields says otherwise), for example {"firstname": "Nombre", "lastname": "Apellido"}. With any label set, the question text is kept for screen readers and the response column but not shown. Ignored on slides.',
  'branding.density':
    'One page layout only. "compact" removes the lines between questions and spaces fields 16 px apart, like a regular web form; "comfortable" (the default when absent) is the original spacing. Ignored on slides.',
  'steps.[].scheduler.provider':
    'calendly, hubspot_meetings or dcal (Dapta\'s own scheduler). A scheduler step the dForms editor adds is born with dcal; absent means calendly, so a step stored before dCal existed still reads as Calendly. Calendly event types come from list_event_types with provider calendly (provider is required). dCal event types cannot be listed over MCP: the event is picked in the form editor, and a step left without a url asks for it there.',
  'branding.backgroundStyle':
    'How the page behind the form is painted: solid (the background colour), gradient, glow, or image. "image" shows branding.backgroundImage behind the form; without an image it renders as solid. Absent = solid.',
  'branding.backgroundImage':
    'An image behind the form, per form (the brand kit has no background image). Shown only with backgroundStyle "image". An https image URL only: the form page is served over https, so an http URL is saved and shown as https (check the image loads there). null removes it. The dForms editor shows it in Design, under Background.',
  'branding.backgroundOverlay':
    'How dark the layer over the background image is, 0 to 100 (absent = 55): it keeps the text readable over a busy photo. Only read with backgroundStyle "image".',
  'branding.buttonTextColor':
    'Text color of the solid button (buttonStyle "solid"). Leave it out for the automatic color that contrasts with primaryColor. Ignored when buttonStyle is "outline" or "soft".',
};

/** The schema itself and every object variant of a nullable or union node. */
function variants(node: unknown): JsonSchema[] {
  if (!node || typeof node !== 'object') return [];
  const n = node as JsonSchema;
  const out: JsonSchema[] = [n];
  for (const key of ['anyOf', 'oneOf', 'allOf'] as const) {
    const list = n[key];
    if (Array.isArray(list)) for (const member of list) out.push(...variants(member));
  }
  return out;
}

/** The nodes a path segment leads to from `nodes`. */
function step(nodes: JsonSchema[], segment: string): JsonSchema[] {
  const next: JsonSchema[] = [];
  for (const node of nodes) {
    for (const v of variants(node)) {
      if (segment === '[]') {
        if (v.items && typeof v.items === 'object') next.push(v.items as JsonSchema);
      } else {
        const props = v.properties as Record<string, JsonSchema> | undefined;
        if (props && props[segment]) next.push(props[segment]);
      }
    }
  }
  return next;
}

/**
 * Remove the field at `path` from every object it can appear in, pin it to
 * `replacement` when one is given, or keep it with `keepWith` as its
 * description. Returns how many properties were touched,
 * so a path that no longer matches the schema (a field renamed in
 * `@quill/types`) is noticed instead of silently ignored.
 */
function removeField(
  root: JsonSchema,
  path: string,
  replacement?: JsonSchema,
  keepWith?: string,
): number {
  const segments = path.split('.');
  const field = segments.pop()!;
  let nodes: JsonSchema[] = [root];
  for (const segment of segments) nodes = step(nodes, segment);
  let removed = 0;
  for (const node of nodes) {
    for (const v of variants(node)) {
      const props = v.properties as Record<string, unknown> | undefined;
      if (props && field in props) {
        if (replacement) props[field] = { ...replacement };
        else if (keepWith !== undefined) props[field] = { ...(props[field] as JsonSchema), description: keepWith };
        else delete props[field];
        if (Array.isArray(v.required)) v.required = v.required.filter((r) => r !== field);
        removed++;
      }
    }
  }
  return removed;
}

/** The `type` constant of one `destinations[]` variant, or undefined. */
function destinationTypeOf(variant: unknown): string | undefined {
  const props = (variant as JsonSchema | null)?.properties as Record<string, { const?: unknown }> | undefined;
  return typeof props?.type?.const === 'string' ? props.type.const : undefined;
}

/**
 * Drop the variants of {@link HIDDEN_DESTINATION_TYPES} from `destinations[]`
 * and `events` from the variants of {@link EVENTS_WITHOUT_CONTROL}. Throws when
 * either finds nothing, so a renamed type cannot quietly publish them again.
 */
function hideDestinationParts(root: JsonSchema): void {
  const hidden = new Set<string>();
  const stripped = new Set<string>();
  for (const node of step(step([root], 'destinations'), '[]')) {
    for (const key of ['anyOf', 'oneOf'] as const) {
      const list = node[key];
      if (!Array.isArray(list)) continue;
      node[key] = list.filter((member) => {
        const type = destinationTypeOf(member);
        if (type === undefined) return true;
        if (HIDDEN_DESTINATION_TYPES.includes(type)) {
          hidden.add(type);
          return false;
        }
        const props = (member as JsonSchema).properties as Record<string, unknown> | undefined;
        if (EVENTS_WITHOUT_CONTROL.includes(type) && props && 'events' in props) {
          delete props.events;
          stripped.add(type);
        }
        return true;
      });
    }
  }
  for (const type of HIDDEN_DESTINATION_TYPES) {
    if (!hidden.has(type)) throw new Error(`Hidden destination type ${type} is not in formConfigSchema any more.`);
  }
  for (const type of EVENTS_WITHOUT_CONTROL) {
    if (!stripped.has(type)) throw new Error(`Destination type ${type} has no events in formConfigSchema any more.`);
  }
}

/** Set `description` on the field at `path` everywhere it appears; returns how many. */
function describeField(root: JsonSchema, path: string, description: string): number {
  const segments = path.split('.');
  const field = segments.pop()!;
  let nodes: JsonSchema[] = [root];
  for (const segment of segments) nodes = step(nodes, segment);
  let described = 0;
  for (const node of nodes) {
    for (const v of variants(node)) {
      const props = v.properties as Record<string, JsonSchema> | undefined;
      if (props && props[field]) {
        props[field] = { ...props[field], description };
        described++;
      }
    }
  }
  return described;
}

/**
 * The form config as a JSON Schema (draft-07), generated from
 * `formConfigSchema` so it can never drift from what the API parses, minus the
 * fields in `UNSUPPORTED_CONFIG_FIELDS` (the editor defaults among them stay,
 * pinned to the value the editor writes: `EDITOR_DEFAULT_FIELDS`; the fields a
 * form carries from a template or the kit stay as they are:
 * `KEPT_AS_READ_FIELDS`).
 *
 * Every sub-schema is inlined (`$refStrategy: 'none'`): the reveal shape is
 * used both at the top level and inside steps, and a `$ref` from one to the
 * other would dangle once the top-level copy is removed.
 *
 * `steps` is marked required. The zod schema defaults it to `[]`, but a `PUT`
 * with an API key that leaves it out is refused (`STEPS_REQUIRED`), and the
 * skill tells the agent to always send the whole list.
 */
/**
 * Who reads the schema: an agent on the REST API (the skill) sends the config
 * to `POST /v1/forms` and `PUT /v1/forms/{id}`; an agent on the MCP sends it to
 * the `create_form` and `update_form` tools. The description names the calls
 * the reader makes.
 */
export type ConfigSchemaAudience = 'rest' | 'mcp';

const SCHEMA_DESCRIPTION: Record<ConfigSchemaAudience, string> = {
  rest: 'The `config` object of a dForms form, as POST /v1/forms and PUT /v1/forms/{id} accept it. Fields the editor cannot show are left out (the API refuses them with UNSUPPORTED_FIELD), except the defaults the editor writes itself, which only take that value, and the fields a form carries from a template or the brand kit, which only go back as read.',
  mcp: 'The `config` argument of create_form and update_form. Fields the editor cannot show are left out (they are refused with UNSUPPORTED_FIELD), except the defaults the editor writes itself, which only take that value, and the fields a form carries from a template or the brand kit, which only go back as read. additionalProperties is false everywhere: any other field is refused, never dropped.',
};

export function formConfigJsonSchema(audience: ConfigSchemaAudience = 'rest'): JsonSchema {
  const schema = zodToJsonSchema(formConfigSchema, {
    $refStrategy: 'none',
    target: 'jsonSchema7',
  }) as JsonSchema;
  for (const path of UNSUPPORTED_CONFIG_FIELDS) {
    if (removeField(schema, path, EDITOR_DEFAULT_FIELDS[path], KEPT_AS_READ_FIELDS[path]) === 0) {
      throw new Error(`Unsupported config field ${path} is not in formConfigSchema any more.`);
    }
  }
  hideDestinationParts(schema);
  for (const [path, description] of Object.entries(FIELD_DESCRIPTIONS)) {
    if (describeField(schema, path, description) === 0) {
      throw new Error(`Described config field ${path} is not in formConfigSchema any more.`);
    }
  }
  const required = new Set(Array.isArray(schema.required) ? (schema.required as string[]) : []);
  required.add('steps');
  return {
    $schema: schema.$schema,
    $id: 'form-config.schema.json',
    title: 'dForms form config (version 1)',
    description: SCHEMA_DESCRIPTION[audience],
    ...Object.fromEntries(Object.entries(schema).filter(([k]) => k !== '$schema')),
    required: [...required],
  };
}
