---
'@quill/db': patch
'@quill/engine': patch
'@quill/notifications': patch
---

Managed email notifications now retry transient failures for just over two
hours with the default five attempts. Retries keep the original idempotency
key. Permanent refusals appear as skipped in delivery history. Existing failed
deliveries stay failed.

A malformed receipt address skips the receipt without changing the submitted
answers or switching to a different recipient.
