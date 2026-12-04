---
'@quill/mcp': minor
'@quill/shared': minor
---

New `get_website_branding` MCP tool and `GET /v1/branding/website` route: they read a public website and report its logo candidates (each with a confidence), brand, background and text colors, typefaces mapped to a dForms `fontFamily`, and site name, with a `suggested` object ready for `update_brand_kit` or a form's branding. The fetch only reaches public addresses (ports 80 and 443, every resolved address checked on the connection itself and on each redirect), within 8 seconds and 1.5 MB, and stores nothing. The form config guide now describes the per form background image (`branding.backgroundStyle` "image", `backgroundImage`, `backgroundOverlay`), the brand kit tools say the kit has none, and `update_form` warns when an image would not show or is served over http.
