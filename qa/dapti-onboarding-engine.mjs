/**
 * Dapti's side of the scripted onboarding, for qa/dapti-preview-mock.mjs: what
 * its dForms skill answers to the turns the page marks (`lib/dapti/script.ts`
 * in apps/web), with the form really saved through the API, stage by stage.
 *
 *  - `onboarding_step=questions`: no write, one line and the list of questions
 *    (`dforms-onboarding-questions`). A message typed on that step that asks to
 *    take one out ("quita la 2") answers with the whole new list; any other, in words.
 *  - `onboarding_start=`: the form in four saved drafts (cover, brand,
 *    questions, ending), then the ready block (`dforms-onboarding`). With a
 *    form open, that one is finished: never a second one.
 *  - anything else: the form open is edited and the answer ends on the publish
 *    card, "Publicar" publishes it, and the rest is answered in words.
 *
 * `faults`, one taken per marked turn, is what goes wrong in it:
 *   ok        nothing (to let one go by)
 *   words     the questions come with no block
 *   at-once   an older skill: the form in one write, even when asked for questions
 *   half      the build stops after the second stage, with no ready block
 *   cut       the stream is cut after the first stage; the build goes on behind it
 *   dead      the stream is cut after the second stage, and so is the build
 *   gate      no free messages left
 */

const LISTS = {
  es: [
    { label: '¿Qué estás buscando?', description: 'Comprar, Vender, Solo mirar' },
    { label: '¿Para cuándo lo necesitas?', description: 'Esta semana, Este mes, Más adelante' },
    { label: '¿Cuál es tu presupuesto?', description: 'Monto' },
    { label: '¿Cómo te llamas?' },
    { label: '¿Cuál es tu WhatsApp?' },
  ],
  en: [
    { label: 'What are you looking for?', description: 'Buy, Sell, Just looking' },
    { label: 'When do you need it?', description: 'This week, This month, Later' },
    { label: 'What is your budget?', description: 'Amount' },
    { label: 'What is your name?' },
    { label: 'What is your phone number?' },
  ],
};
const WORDS = {
  es: {
    ask: 'Estas son las que te propongo.',
    card: 'Estas son las preguntas de tu form',
    changed: 'Listo, la quité.',
    plain: 'Claro. Es gratis, y lo puedes cambiar cuando quieras.',
    name: 'Cuéntanos qué buscas',
    sub: 'Son pocas preguntas y tomas menos de un minuto.',
    start: 'Empezar',
    banner: 'Hecho para ti',
    thanks: 'Gracias, te escribimos pronto',
    reveal: 'Revisando tus respuestas',
    ready: 'Tu form está listo. Mira cómo quedó en la vista previa.',
    next: '¿Qué quieres hacer ahora?',
    options: ['Publicar y copiar el link', 'Cambiar las preguntas', 'Usar otro formato'],
    half: 'Guardé la portada, pero no pude guardar las preguntas.',
    edited: 'Listo, cambié el botón.',
    publish: 'Publicar los cambios',
    confirm: 'Publicar',
    cancel: 'Descartar cambios',
    published: 'Publicado. Ya puedes compartirlo.',
    button: 'Empecemos',
  },
  en: {
    ask: 'These are the ones I suggest.',
    card: 'These are the questions of your form',
    changed: 'Done, I took it out.',
    plain: 'Sure. It is free, and you can change it whenever you want.',
    name: 'Tell us what you need',
    sub: 'A few questions, less than a minute.',
    start: 'Start',
    banner: 'Made for you',
    thanks: 'Thank you, we will write soon',
    reveal: 'Going through your answers',
    ready: 'Your form is ready. Look at it in the preview.',
    next: 'What do you want to do now?',
    options: ['Publish and copy the link', 'Change the questions', 'Use another format'],
    half: 'I saved the cover, but could not save the questions.',
    edited: 'Done, I changed the button.',
    publish: 'Publish the changes',
    confirm: 'Publish',
    cancel: 'Discard changes',
    published: 'Published. You can share it now.',
    button: 'Let us start',
  },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const quoted = (text) => JSON.stringify(text);

/** Whether a message is in Spanish, as Dapti goes by the last one. */
const languageOf = (question) => (/[áéíóúñ¿¡]|\b(las?|el|mi|quita|publicar|con|cambia)\b/i.test(question) ? 'es' : 'en');

function questionsBlock(text, card, list) {
  const rows = list.flatMap((q) => [`  - label: ${quoted(q.label)}`, ...(q.description ? [`    description: ${quoted(q.description)}`] : [])]);
  return [text, '', '```dcb-select', 'id: dforms-onboarding-questions', `question: ${quoted(card)}`, 'multiple: true', 'options:', ...rows, '```'].join('\n');
}

/** The step of one question of the list, `1. ¿Qué carro buscas? (Sedán, SUV)`. */
function stepOf(line, i) {
  const [, label, options] = /^\d+\.\s+(.*?)(?:\s+\(([^()]*)\))?$/.exec(line) ?? [null, line, null];
  const key = `q${i + 1}`;
  if (/llamas|name/i.test(label)) return { key, type: 'name', question: label };
  if (/whatsapp|phone|tel[eé]fono/i.test(label)) return { key, type: 'phone', question: label };
  const list = options?.split(',').map((o) => o.trim()).filter(Boolean) ?? [];
  if (list.length > 1) return { key, type: 'multiple_choice', question: label, options: list.map((o, n) => ({ label: o, value: `o${n + 1}` })) };
  return { key, type: 'text', question: label };
}

export function onboardingEngine({ api, headers = {}, faults = [], stageMs = 900 }) {
  let list = null;
  const call = async (method, path, body) => {
    const res = await fetch(`${api}${path}`, {
      method,
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
    return res.json();
  };

  /** The four stages, each a whole config as Dapti sends it. */
  function stages(w, language, lines, branding) {
    const cover = { enabled: true, headline: w.name, subheadline: w.sub, ctaText: w.start };
    const base = { version: 1, layout: 'slides', language, cover, steps: [] };
    const branded = { ...base, branding, cover: { ...cover, ...(branding?.logo ? { logo: branding.logo } : {}), bannerText: w.banner } };
    const steps = lines.map(stepOf);
    const asked = { ...branded, steps };
    const whole = { ...branded, steps: [...steps, { key: 'resultado', type: 'reveal', reveal: { headline: w.reveal } }], ending: { headline: w.thanks } };
    return [base, branded, asked, whole];
  }

  /**
   * Answers one turn. `emit(tool, input, output)` streams a finished tool,
   * `say(text)` the answer; `cut()` closes the stream as a lost connection
   * does. What it returns is the answer as Dapti would store it.
   */
  return async function answer({ question, context, emit, say, cut, gate }) {
    const line = /^- Onboarding: (.*)$/m.exec(context ?? '')?.[1] ?? '';
    const openForm = /\(form_id=([A-Za-z0-9_-]+),/.exec(context ?? '')?.[1] ?? null;
    const language = languageOf(question);
    const w = WORDS[language];
    const marked = /onboarding_(step|start)=/.test(line);
    const fault = marked ? faults.shift() : undefined;
    const tools = [];
    const done = async (tool, input, output) => {
      tools.push({ tool, input, output });
      await emit(tool, input, output);
    };
    const finish = async (text) => {
      await say(text);
      return { text, tools };
    };
    if (fault === 'gate') return gate();

    if (/onboarding_step=questions/.test(line) && fault !== 'at-once') {
      if (fault === 'words') return finish(w.plain);
      const out = /(?:quita|remove)\D*(\d+)/i.exec(question)?.[1];
      if (out && list) {
        list = list.filter((_, i) => i !== Number(out) - 1);
        return finish(questionsBlock(w.changed, w.card, list));
      }
      if (list) return finish(w.plain);
      list = LISTS[language];
      return finish(questionsBlock(w.ask, w.card, list));
    }

    if (marked) {
      const lines = question.split('\n').slice(1).filter((l) => /^\d+\./.test(l));
      const all = lines.length ? lines : LISTS[language].map((q, i) => `${i + 1}. ${q.label}${q.description ? ` (${q.description})` : ''}`);
      let formId = openForm;
      let silent = false;
      const save = async (stage, config) => {
        await sleep(stageMs);
        if (!formId) {
          const form = await call('POST', '/v1/forms', { name: w.name, config });
          formId = form.id;
          if (!silent) await done('dforms_create_form', { name: w.name, publish: false }, `Created "${w.name}" (${formId}).`);
          return form;
        }
        const form = await call('PUT', `/v1/forms/${formId}`, { config });
        if (!silent) await done('dforms_update_form', { form_id: formId }, `Saved stage ${stage}.`);
        return form;
      };
      const before = formId ? await call('GET', `/v1/forms/${formId}`) : null;
      const brandingOf = (form) => (form?.draftConfig ?? form?.config)?.branding;
      let drafts = stages(w, language, all, brandingOf(before));
      if (fault === 'at-once') {
        await save(4, drafts[3]);
      } else {
        const first = await save(1, { ...drafts[0], ...(brandingOf(before) ? { branding: brandingOf(before) } : {}) });
        // The branding dForms filled in the new draft goes back in every save.
        drafts = stages(w, language, all, brandingOf(first) ?? brandingOf(before));
        if (fault === 'cut') {
          silent = true;
          await cut();
        }
        await save(2, drafts[1]);
        if (fault === 'half') return finish(w.half);
        if (fault === 'dead') {
          await cut();
          return { text: '', tools };
        }
        await save(3, drafts[2]);
        await save(4, drafts[3]);
        // Behind a cut connection Dapti stores only the text it had: none.
        if (silent) return { text: '', tools };
      }
      const options = w.options.map((o) => `  - label: ${quoted(o)}`);
      return finish([w.ready, '', '```dcb-select', 'id: dforms-onboarding', `form_id: ${quoted(formId)}`, `question: ${quoted(w.next)}`, 'options:', ...options, '```'].join('\n'));
    }

    if (openForm && new RegExp(`^(confirmo: |i confirm: |confirm: )?${w.confirm}$`, 'i').test(question.trim())) {
      await call('POST', `/v1/forms/${openForm}/publish`);
      await done('dforms_publish_form', { form_id: openForm }, 'Published.');
      return finish(w.published);
    }
    if (openForm && /cambia|change|agrega|add|formato|format/i.test(question)) {
      const form = await call('GET', `/v1/forms/${openForm}`);
      const config = form.draftConfig ?? form.config;
      await call('PUT', `/v1/forms/${openForm}`, { config: { ...config, cover: { ...config.cover, ctaText: w.button } } });
      await done('dforms_update_form', { form_id: openForm }, 'Saved.');
      return finish([w.edited, '', '```dcb-confirm', `title: ${quoted(w.publish)}`, `form_id: ${quoted(openForm)}`, `confirm: ${quoted(w.confirm)}`, `cancel: ${quoted(w.cancel)}`, '```'].join('\n'));
    }
    return finish(w.plain);
  };
}
