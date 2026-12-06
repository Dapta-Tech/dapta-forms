---
'@quill/shared': patch
---

The rail's first row reads "Dapti" where the home is the chat with Dapti.

- i18n: `admin.chrome.nav.dapti` ("Dapti", EN + ES), the label of the home's row
  on a deployment with the chat on. `admin.chrome.nav.home` stays for a
  deployment without it, which keeps "Home" and the house icon.
- Playbook `formularios-que-venden-con-ia` (EN + ES): after setup you land on
  the chat with Dapti, no longer on "Home" / "Inicio".
