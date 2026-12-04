---
'@quill/engine': patch
'@quill/types': patch
'@quill/shared': patch
'@quill/mcp': patch
---

A form's background image is https only. The config schema upgrades an `http://` background image to `https://` instead of refusing it, so a form saved before the rule keeps validating, and `resolveDesign` applies the same upgrade (`upgradeHttpImageUrl`) so the public form, the builder preview, the Dapti publish preview and the og image all show the image over https. The builder says when a typed http link will be used as https, and the MCP guide describes the field as https only. The `logo`, option icon and `ogImage` fields keep their current rules.
