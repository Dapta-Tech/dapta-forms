'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';
import { getMessages, type Locale } from '@quill/shared';
import { Button } from '@/components/ui/button';
import { useConfirmDialog } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/toast';
import { NOTIFICATION_RECIPIENTS_MAX } from '@quill/types';
import {
  looksLikeEmail,
  NotificationEmailFields,
  type NotificationEmailValue,
} from '@/components/notification-email-fields';
import type { DeliveryKind, FormNotificationView, NotificationEmailKey } from '@/lib/admin-api';
import { hasToken, interpolate, notificationSampleFor } from '@/lib/notification-preview';
import { DeliveryHistory } from '../../integrations/delivery-history';
import {
  loadFormNotificationsAction,
  resetFormNotificationAction,
  saveFormNotificationAction,
} from './connect-emails-actions';
import type { EditorMessages } from './messages';
import { callAction } from '@/lib/call-action';
import { FOCUS_RING } from '@/lib/focus-target';

/** Stable identity so the history's fetch effect does not re-fire each render. */
const EMAIL_HISTORY_KINDS: DeliveryKind[] = ['email'];

/** Same list, same order: what "dirty" means for the recipient rows. */
function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** Blank rows are dropped on save; a filled row that is not an address blocks it. */
function cleanRecipients(list: string[]): string[] {
  return list.map((r) => r.trim()).filter((r) => r.length > 0);
}

/**
 * Emails on the Connect tab — PER-FORM template overrides (Typeform's per-form
 * Follow-ups model). Each of the two submission emails shows one card:
 *
 *   no override — "Using the account template" + a muted sample preview of the
 *                 effective account/stock subject, and a "Customize for this
 *                 form" button that expands the editor prefilled from the
 *                 account layer;
 *   override    — the editor (same fields as Settings → Notifications: toggle,
 *                 subject, body, {{token}} chips, live preview) plus "Use
 *                 account template", which removes the override behind the
 *                 branded confirm dialog.
 *
 * Send-time precedence is form → account → stock, per field. The account-wide
 * template itself is edited in Settings → Notifications (footer note).
 */
export function ConnectEmailsSection({
  formId,
  m,
  locale,
  scored = true,
}: {
  formId: string;
  /** Whether the form has any scoring (`hasScoringSignal`): without it the preview shows no score, like the email. */
  scored?: boolean;
  m: EditorMessages['connect'];
  locale: string;
}) {
  const loc: Locale = locale === 'es' ? 'es' : 'en';
  // The preview's token values: no score or outcome on a form with no scoring.
  const sample = useMemo(() => notificationSampleFor(scored), [scored]);
  // The shared catalog is a plain typed object (same pattern as ConnectPanel's
  // integrations subtree) — safe to resolve in the browser.
  const nm = useMemo(() => getMessages(loc).admin.notifications, [loc]);
  // The delivery-history copy lives with the integrations it was written for;
  // this section reuses the same panel and therefore the same strings.
  const im = useMemo(() => getMessages(loc).admin.integrations, [loc]);

  type LoadState =
    | { status: 'loading' }
    | { status: 'error' }
    | { status: 'ready'; settings: FormNotificationView[] };
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  // Fetch on tab activation — the panel mounts only while Connect is active,
  // so re-entering the tab always shows the latest stored overrides.
  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    loadFormNotificationsAction(formId)
      .then((res) => {
        if (cancelled) return;
        setState(res.ok ? { status: 'ready', settings: res.settings } : { status: 'error' });
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'error' });
      });
    return () => {
      cancelled = true;
    };
  }, [formId, attempt]);

  return (
    <section
      data-testid="connect-emails"
      // `focus=emails`: the chat's email button lands here (lib/focus-target.ts).
      data-focus-target="emails"
      className={`flex flex-col gap-4 rounded-xl border border-border bg-card p-4 ${FOCUS_RING}`}
    >
      <div className="min-w-0">
        <h3 className="text-sm font-semibold text-foreground">{m.emailsTitle}</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">{m.emailsSubtitle}</p>
      </div>

      {state.status === 'loading' ? (
        <div aria-hidden className="flex flex-col gap-3">
          <div className="h-20 animate-pulse rounded-md border border-border bg-muted" />
          <div className="h-20 animate-pulse rounded-md border border-border bg-muted" />
        </div>
      ) : state.status === 'error' ? (
        <div className="flex flex-col items-start gap-3 rounded-md border border-border bg-background/40 p-4">
          <p className="text-sm text-muted-foreground" role="alert">
            {m.emailsLoadError}
          </p>
          <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
            <i aria-hidden className="pi pi-refresh" style={{ fontSize: 12 }} />
            {m.retry}
          </Button>
        </div>
      ) : (
        state.settings.map((s) => (
          <FormEmailCard key={s.emailKey} formId={formId} setting={s} locale={loc} mc={m} nm={nm} sample={sample} />
        ))
      )}

      {/* Only rows enqueued since this section shipped can be attributed to a
          form — the email payload did not carry `formId` before. Older sends are
          not missing, they are unattributable, and the panel cannot tell the
          difference, so it says nothing about them. */}
      <DeliveryHistory
        formId={formId}
        kinds={EMAIL_HISTORY_KINDS}
        title={im.historyEmailTitle}
        locale={loc}
        m={im}
        testId="email-history"
      />

      <p className="text-xs text-muted-foreground">
        <i aria-hidden className="pi pi-info-circle" style={{ fontSize: 11 }} /> {m.emailsGlobalNote}
      </p>
    </section>
  );
}

/** `{{formLink}}` is produced for the owner notice only; do not offer a dead chip on the receipt. */
function visibleTokens(key: NotificationEmailKey, tokens: string[]): string[] {
  return key === 'submission_confirmed' ? tokens.filter((t) => t !== 'formLink') : tokens;
}

/** One email's per-form card: inherit state or the expanded override editor. */
function FormEmailCard({
  formId,
  setting,
  locale,
  mc,
  nm,
  sample,
}: {
  formId: string;
  setting: FormNotificationView;
  locale: Locale;
  mc: EditorMessages['connect'];
  nm: ReturnType<typeof getMessages>['admin']['notifications'];
  sample: Record<string, string>;
}) {
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const { confirm: confirmDialog, dialog } = useConfirmDialog();

  const key: NotificationEmailKey = setting.emailKey;
  const def = locale === 'es' ? setting.defaults.es : setting.defaults.en;
  const title = key === 'submission_received' ? nm.receivedTitle : nm.confirmedTitle;
  const subtitle = key === 'submission_received' ? nm.receivedSubtitle : nm.confirmedSubtitle;

  // The effective ACCOUNT layer this form inherits (account override or stock).
  const accountSubject = setting.account.subject ?? def.subject;
  const accountBody = setting.account.body ?? def.body;
  // Recipients belong to the owner notice; the receipt addresses the respondent.
  const hasRecipients = key === 'submission_received';
  const accountRecipients = setting.account.recipients ?? [];

  // `override` = the last PERSISTED form row (null = inheriting); `value` = the
  // editor draft. The editor is open whenever an override exists, or after
  // "Customize" (draft prefilled from the account layer, saved only on Save).
  const [override, setOverride] = useState(setting.override);
  const [editing, setEditing] = useState(setting.override !== null);
  const [value, setValue] = useState<NotificationEmailValue>({
    enabled: setting.override?.enabled ?? setting.account.enabled,
    subject: setting.override?.subject ?? accountSubject,
    body: setting.override?.body ?? accountBody,
    recipients: setting.override?.recipients ?? accountRecipients,
  });

  const savedValue: NotificationEmailValue = {
    enabled: override?.enabled ?? setting.account.enabled,
    subject: override?.subject ?? accountSubject,
    body: override?.body ?? accountBody,
    recipients: override?.recipients ?? accountRecipients,
  };
  const draftRecipients = value.recipients ?? [];
  const recipientsInvalid = draftRecipients.some(
    (r) => r.trim().length > 0 && !looksLikeEmail(r),
  );
  const dirty =
    value.enabled !== savedValue.enabled ||
    value.subject !== savedValue.subject ||
    value.body !== savedValue.body ||
    (hasRecipients &&
      !sameList(cleanRecipients(draftRecipients), savedValue.recipients ?? []));

  const tokenLabels: Record<string, string> = {
    formName: nm.tokenFormName,
    respondentName: nm.tokenRespondentName,
    respondentEmail: nm.tokenRespondentEmail,
    score: nm.tokenScore,
    outcomeLabel: nm.tokenOutcomeLabel,
    formLink: nm.tokenFormLink,
    answers: nm.tokenAnswers,
  };
  // The owner notice exists to carry the answers; a body without the token
  // silently sends an email with nothing useful in it, so say so permanently.
  const answersMissing = key === 'submission_received' && !hasToken(value.body, 'answers');

  function openEditor() {
    setValue({
      enabled: override?.enabled ?? setting.account.enabled,
      subject: override?.subject ?? accountSubject,
      body: override?.body ?? accountBody,
      recipients: override?.recipients ?? accountRecipients,
    });
    setEditing(true);
  }

  function onSave() {
    startTransition(async () => {
      // The override PINS this form's copy verbatim (subject/body/enabled) —
      // unlike the account editor there is no "equals default → null" collapse:
      // customizing means "keep this exact copy even if the account changes".
      const res = await callAction(() =>
        saveFormNotificationAction(formId, key, {
          enabled: value.enabled,
          subject: value.subject,
          body: value.body,
          // Recipients are the one field that does NOT pin by default: a draft
          // still equal to the account list saves as null, so the form keeps
          // following the account. Emptying the rows saves [], which is the
          // deliberate "this form notifies the owner only" and stops inheriting.
          ...(hasRecipients
            ? {
                recipients: sameList(cleanRecipients(draftRecipients), accountRecipients)
                  ? null
                  : cleanRecipients(draftRecipients),
              }
            : {}),
        }),
      );
      if (res.ok) {
        setOverride(res.setting.override);
        setValue((v) => ({ ...v, recipients: res.setting.override?.recipients ?? accountRecipients }));
        toast.success(nm.saveSuccess);
      } else {
        toast.error(nm.saveError);
      }
    });
  }

  async function onUseAccount() {
    // Unsaved draft (no stored override) → just collapse, nothing to remove.
    if (override === null) {
      setEditing(false);
      return;
    }
    const ok = await confirmDialog({
      title: getMessages(locale).dialog.resetEmailTitle,
      message: mc.emailsUseAccountConfirm,
      confirmLabel: mc.emailsUseAccount,
      destructive: true,
    });
    if (!ok) return;
    startTransition(async () => {
      const res = await callAction(() => resetFormNotificationAction(formId, key));
      if (res.ok) {
        setOverride(null);
        setEditing(false);
        toast.success(nm.resetSuccess);
      } else {
        toast.error(nm.saveError);
      }
    });
  }

  return (
    <div
      data-testid={`connect-email-${key}`}
      className="rounded-md border border-border bg-background/40 p-4"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h4 className="text-sm font-semibold">{title}</h4>
          <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>
        </div>
        <span
          data-testid={`connect-email-badge-${key}`}
          className={`shrink-0 rounded-full border px-2 py-0.5 text-2xs font-medium uppercase tracking-wide ${
            override !== null
              ? 'border-primary-edge/50 text-primary'
              : 'border-border text-muted-foreground'
          }`}
        >
          {override !== null ? mc.emailsCustomBadge : mc.emailsUsingAccount}
        </span>
      </div>

      {!editing ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
          {/* Muted sample preview of the account/stock subject this form inherits. */}
          <p
            data-testid={`connect-email-account-preview-${key}`}
            className="min-w-0 flex-1 truncate text-xs text-muted-foreground"
            title={accountSubject}
          >
            <span className="font-medium">{nm.previewSubject}: </span>
            {interpolate(accountSubject, sample)}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid={`connect-email-customize-${key}`}
            onClick={openEditor}
          >
            <i aria-hidden className="pi pi-pencil" style={{ fontSize: 11 }} />
            {mc.emailsCustomize}
          </Button>
        </div>
      ) : (
        <>
          <NotificationEmailFields
            value={value}
            onChange={setValue}
            sample={sample}
            tokens={visibleTokens(key, setting.tokens)}
            labels={{
              enabledLabel: nm.enabledLabel,
              enabledHint: nm.enabledHint,
              subjectLabel: nm.subjectLabel,
              bodyLabel: nm.bodyLabel,
              tokensLabel: nm.tokensLabel,
              tokensHint: nm.tokensHint,
              previewLabel: nm.previewLabel,
              previewSubject: nm.previewSubject,
              previewExpand: nm.previewExpand,
              previewMock: nm.previewMock,
              tokenLabels,
              recipientsLabel: nm.recipientsLabel,
              recipientsHint: nm.recipientsHint,
              recipientsEmpty: nm.recipientsEmpty,
              recipientsAdd: nm.recipientsAdd,
              recipientsRemove: nm.recipientsRemove,
              recipientsPlaceholder: nm.recipientsPlaceholder,
              recipientsInvalid: nm.recipientsInvalid,
            }}
            testIdPrefix={`connect-email-${key}`}
            notice={answersMissing ? nm.answersMissing : null}
            recipients={
              hasRecipients
                ? {
                    max: NOTIFICATION_RECIPIENTS_MAX,
                    // Which layer is winning, said out loud: a stored override of
                    // null means the rows below are the account's, not this form's.
                    note: (override?.recipients ?? null) === null ? nm.recipientsFollowingAccount : null,
                  }
                : undefined
            }
          />
          <div className="mt-4 flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              data-testid={`connect-email-use-account-${key}`}
              onClick={onUseAccount}
              disabled={pending}
            >
              {mc.emailsUseAccount}
            </Button>
            <Button
              type="button"
              data-testid={`connect-email-save-${key}`}
              onClick={onSave}
              disabled={pending || recipientsInvalid || (override !== null && !dirty)}
              className="min-w-[130px]"
            >
              {pending ? nm.saving : nm.save}
            </Button>
          </div>
        </>
      )}
      {dialog}
    </div>
  );
}
