# Onboarding demo image bank

The images of the demo form dForms builds when a person finishes the first-run
wizard choosing Dapti (`packages/db/src/templates/onboarding-demo.ts`). The
templates point at these files with absolute URLs built at runtime from the
app's public origin (`PUBLIC_APP_URL`), so nothing here depends on a third-party
host being up.

Renaming or deleting a file breaks every demo already created with it: add a new
file instead and point the template at it.

## Files

| File | Used by | Size | Source |
|---|---|---|---|
| `leads-bg.jpg` | leads, background | 1600 px | Unsplash, `images.unsplash.com/photo-1497366216548-37526070297c` |
| `feedback-bg.jpg` | feedback, background | 1600 px | Unsplash, `images.unsplash.com/photo-1495474472287-4d71bcdd2085` |
| `event-bg.jpg` | event, background | 1600 px | Unsplash, `images.unsplash.com/photo-1540575467063-178a50c2df87` |
| `applications-bg.jpg` | applications, background | 1600 px | Unsplash, `images.unsplash.com/photo-1522202176988-66273c2fd55f` |
| `feedback-food.jpg` | feedback, option "food" | 400x300 | Unsplash, `images.unsplash.com/photo-1414235077428-338989a2e8c0` |
| `feedback-coffee.jpg` | feedback, option "coffee" | 400x300 | Unsplash, `images.unsplash.com/photo-1495474472287-4d71bcdd2085` |
| `feedback-place.jpg` | feedback, option "place" | 400x300 | Unsplash, `images.unsplash.com/photo-1517248135467-4c7edcad34c4` |
| `feedback-service.jpg` | feedback, option "service" | 400x300 | Unsplash, `images.unsplash.com/photo-1555396273-367ea4eb4db5` |
| `event-ai-sales.jpg` | event, option "sales with AI" | 400x300 | Unsplash, `images.unsplash.com/photo-1556761175-5973dc0f32e7` |
| `event-content.jpg` | event, option "content marketing" | 400x300 | Unsplash, `images.unsplash.com/photo-1460925895917-afdab827c52f` |
| `event-product.jpg` | event, option "product and data" | 400x300 | Unsplash, `images.unsplash.com/photo-1551836022-d5d88e9218df` |
| `event-networking.jpg` | event, option "networking" | 400x300 | Unsplash, `images.unsplash.com/photo-1515187029135-18ee286d815b` |
| `logo-es.png`, `logo-en.png` | every template, sample logo | 480x160 | Made for dForms; sources `logo-es.svg`, `logo-en.svg` |

The photos are under the [Unsplash License](https://unsplash.com/license): free
to use, copy and modify, commercial use included, no permission or attribution
required. They were downloaded on 2026-12-09, resized (backgrounds to 1600 px
wide, options cropped to 400x300) and re-encoded as progressive JPEG with
mozjpeg (quality 72 for backgrounds, 74 for options).

JPEG and PNG rather than WebP on purpose: the share card renderer
(`apps/web/lib/og-remote-image.ts`) cannot decode WebP, and a form's logo and
background can end up on it.
