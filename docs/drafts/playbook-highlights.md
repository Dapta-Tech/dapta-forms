# Playbook highlights: proposed copy (draft, not shipped)

Proposed `highlight1` to `highlight3` for the nine published playbooks: three
short lines, "what this playbook brings", written from each playbook's teaser
and section headings. **Nothing here is live.** No playbook file sets these keys
yet, so `GET /v1/public/playbooks` and `GET /v1/me/playbooks` serve
`highlights: []` for every playbook until the approved lines are copied into the
front matter of `packages/shared/content/playbooks/{es,en}/<slug>.md`.

Rules the build enforces once they are added (`scripts/playbooks.mjs`): all
three or none, at most 120 characters each, no dash as punctuation, and set in
both languages or in neither.

To approve: edit the lines below, then copy them into each file as

```
highlight1: ...
highlight2: ...
highlight3: ...
```

and run `pnpm --filter @quill/shared playbooks`.

## calificador-claude

| | ES | EN |
|---|---|---|
| 1 | Los 4 prompts para que Claude defina tu cliente ideal y lo que realmente vendes | The 4 prompts that get Claude to define your ideal customer and what you really sell |
| 2 | Las 7 preguntas que separan al comprador del curioso, con su puntaje | The 7 questions that tell a buyer from a browser, each with its score |
| 3 | Los finales AGENDA, NUTRE y DESCARTA, listos para armar en dForms | The Book, Nurture and Discard endings, ready to build in dForms |

## chatgpt-recomiende-tu-marca

| | ES | EN |
|---|---|---|
| 1 | Cómo decide ChatGPT a qué marca nombrar cuando alguien pregunta | How ChatGPT decides which brand to name when someone asks |
| 2 | Un test de 15 minutos con 5 prompts para ver dónde estás hoy | A 15-minute test with 5 prompts to see where you stand today |
| 3 | El plan de 30 días: SEO, GEO, Reddit, reseñas y YouTube | The 30-day plan: SEO, GEO, Reddit, reviews and YouTube |

## equipo-4-subagentes-ventas

| | ES | EN |
|---|---|---|
| 1 | Los 4 roles: investigador, calificador, redactor y seguimiento | The 4 roles: researcher, qualifier, writer and follow-up |
| 2 | La configuración de cada subagente, lista para copiar en Claude Code | Each subagent's setup, ready to paste into Claude Code |
| 3 | Tu rutina diaria, los costos y las trampas antes de empezar | Your daily routine, the costs and the traps to know first |

## formularios-que-venden-con-ia

| | ES | EN |
|---|---|---|
| 1 | Conecta dForms a Claude o ChatGPT en minutos, con tu cuenta gratis | Connect dForms to Claude or ChatGPT in minutes, on a free account |
| 2 | 4 prompts para cotización, quiz, más respuestas y antes de la llamada | 4 prompts for quotes, a quiz, more responses and pre-call questions |
| 3 | Qué hacer con cada respuesta para que se convierta en venta | What to do with each response so it turns into a sale |

## hook-de-dolor

| | ES | EN |
|---|---|---|
| 1 | Los 3 tipos de dolor y un mapa para encontrar el tuyo en 15 minutos | The 3 kinds of pain and a map to find yours in 15 minutes |
| 2 | La fórmula de 4 partes y 8 plantillas para llenar | The 4-part formula and 8 templates to fill in |
| 3 | Cómo probar 3 hooks con unos 300 dólares antes de escalar | How to test 3 hooks with about 300 dollars before you scale |

## manual-del-vendedor

| | ES | EN |
|---|---|---|
| 1 | La fórmula para cobrar más y encontrar tu precio real | The formula to charge more and find your real price |
| 2 | Las 4 formas de conseguir clientes y cuánto pagar por cada uno | The 4 ways to land clients and how much to pay for each one |
| 3 | Cómo responder cualquier excusa y cerrar en 4 pasos | How to answer any objection and close in 4 steps |

## meta-ads-leads-calificados

| | ES | EN |
|---|---|---|
| 1 | Cómo respetar la learning phase y elegir entre CBO y ABO | How to respect the learning phase and choose between CBO and ABO |
| 2 | Un sistema para probar creativos y la anatomía del anuncio que convierte | A creative testing system and the anatomy of an ad that converts |
| 3 | El píxel limpio que solo aprende de tus leads buenos, y el plan de 30 días | The clean pixel that learns only from your good leads, plus a 30-day plan |

## prompts-prohibidos-vender-con-ia

| | ES | EN |
|---|---|---|
| 1 | Tu ficha de ventas: el paso cero que hace funcionar cada prompt | Your sales sheet: the step zero that makes every prompt work |
| 2 | 12 prompts para primer contacto, seguimiento, no-show y «está muy caro» | 12 prompts for first contact, follow-up, no-shows and "it's too expensive" |
| 3 | El nivel 10K: un filtro que califica a tus leads sin ti | The 10K level: a filter that qualifies your leads without you |

## vender-en-autopiloto-con-ia

| | ES | EN |
|---|---|---|
| 1 | Las 5 fugas de dinero que hoy tienen tus ventas | The 5 money leaks in your sales today |
| 2 | 5 herramientas de IA para conseguir, calificar y dar seguimiento | 5 AI tools to find, qualify and follow up with customers |
| 3 | El sistema completo para vender en autopiloto mientras tú cierras | The complete system to sell on autopilot while you close |
