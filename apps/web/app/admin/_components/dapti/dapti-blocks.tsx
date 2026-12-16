'use client';

import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { getMessages, t, type FormsMessages, type Locale } from '@quill/shared';
import {
  CANCEL_MESSAGE,
  CONFIRM_PREFIX,
  confirmNoKind,
  discardMessageFor,
  type DaptiConfirmReply,
  type DaptiConfirmState,
} from '@/lib/dapti/chat-state';
import { DCB_MULTI_SEPARATOR, inAppPath, isNoneOption, multiSelectLabels, type DaptiBlock } from '@/lib/dapti/dcb';
import { isMotionKind, resolveChoice } from '@/lib/dapti/choice-preview';
import { blockLocale } from '@/lib/dapti/block-locale';
import { publicLinkOf } from '@/lib/dapti/public-link';
import type { DcbType } from '@/lib/dapti/dcb-types';
import { copyHandoffPrompt, requestDaptaHandoff } from '@/lib/dapti/handoff-client';
import { cn } from '@/lib/cn';
import { DaptaMark } from '@/components/brand/dapta-logo';
import { useToast } from '@/components/toast';
import { isPublishCard, publishCardFormId } from '@/lib/dapti/publish-preview';
import { MetricsBody, ResponsesBody } from './dapti-data-blocks';
import { useFormOpener } from './dapti-form-opener';
import { OpenFormButton, PublishPreview } from './dapti-publish-preview';
import { ChoiceGrid, LogoChoice, MotionChoiceGrid } from './dapti-choice';
import { DAPTI_ACTIONS, daptiButton } from './dapti-buttons';
import { DaptiInlineLink, LINK_LEAD, LINK_TRAIL, useDaptiLinks } from './dapti-public-link';

export type DaptiMessages = FormsMessages['admin']['home']['dapti'];

/**
 * What a `dcb-confirm` sends: the block protocol's words, never translated on
 * the wire (`lib/dapti/chat-state.ts`); the bubble says them in the card's
 * language (`daptiConfirmReplyText`).
 */
export { CANCEL_MESSAGE, CONFIRM_PREFIX, DISCARD_MESSAGES, EDIT_MESSAGE } from '@/lib/dapti/chat-state';

/** Dial codes of the countries the phone block may be limited to. */
const DIAL_CODES: Record<string, string> = {
  CO: '+57',
  MX: '+52',
  US: '+1',
  ES: '+34',
  AR: '+54',
  CL: '+56',
  PE: '+51',
  EC: '+593',
  BR: '+55',
  GT: '+502',
  CR: '+506',
  PA: '+507',
  DO: '+1',
  UY: '+598',
  VE: '+58',
  BO: '+591',
  PY: '+595',
};

export interface BlockProps {
  block: DaptiBlock;
  m: DaptiMessages;
  /** Send a message as the person, as if they had typed it. */
  onSend: (text: string, opts?: { liteUpgradeAck?: boolean }) => void;
  /** The person's reply to this block, once there is one: the block is then answered. */
  answer: string | null;
  /** True while Dapti is answering, or once the block is answered. */
  disabled: boolean;
  /**
   * Where a `dcb-confirm` stands (`daptiConfirmStates`): a confirm card is
   * answered only by its own buttons, never by whatever the person typed
   * next. Absent: open.
   */
  confirmState?: DaptiConfirmState;
  /** Which button answered a `dcb-confirm` (`daptiConfirmChoices`), null while none did. */
  confirmChoice?: DaptiConfirmReply['kind'] | null;
  /** The Dapta app, for the blocks only it can complete; null hides their button. */
  daptaUrl: string | null;
  /**
   * Dapta can be opened with the person's request already sent ("Do it with
   * Dapti", `POST /api/dapti/handoff`). False where the deployment has no
   * Dapta app: the handoff card then shows no button.
   */
  daptaHandoff?: boolean;
  /** This app's origin, to accept a block link written as a full URL. */
  origin?: string;
  /**
   * The form the conversation is about (the one its preview shows), for a
   * publish card that names none: its pictures are of that form's draft.
   */
  conversationFormId?: string | null;
  /** The language the text of the answer around the card is written in, when it says (`textLocale`). */
  answerLocale?: Locale | null;
  /** The language the card speaks, worked out from the two above (set by `DaptiBlockView`). */
  cardLocale?: Locale | null;
  /**
   * The language of the conversation at this answer, for a card whose answer
   * and own words do not say (`daptiConversationLocales`). Null: the platform's.
   */
  conversationLocale?: Locale | null;
}

function Frame({
  type,
  children,
  className,
  confirmState,
  tone,
  onOpen = null,
}: {
  type: string;
  children: ReactNode;
  className?: string;
  confirmState?: DaptiConfirmState;
  tone?: 'danger';
  /**
   * What a tap on the card itself does, beside its own buttons and links: they
   * answer alone, and text being selected is no tap. For a pointer only; the
   * card holds a button that does the same.
   */
  onOpen?: (() => void) | null;
}) {
  return (
    <div
      onClick={
        onOpen
          ? (e) => {
              if ((e.target as Element).closest('a, button') || window.getSelection()?.toString()) return;
              onOpen();
            }
          : undefined
      }
      data-testid="dapti-block"
      data-dcb-type={type}
      data-confirm-state={confirmState}
      data-tone={tone}
      className={cn('mt-3 rounded-2xl border border-border bg-card p-4 first:mt-0', onOpen && 'cursor-pointer', className)}
    >
      {children}
    </div>
  );
}

function optionClass(selected: boolean) {
  return cn(
    'flex w-full min-h-11 items-center gap-3 rounded-xl border px-3 py-2 text-left text-sm transition-colors',
    selected
      ? 'border-signal-edge bg-signal/15 font-semibold text-foreground'
      : 'border-border bg-background text-foreground enabled:hover:border-foreground/40 enabled:hover:bg-accent disabled:opacity-60',
  );
}

/**
 * A select that takes several options (`multiple: true`): each option a
 * checkbox (a button with `role="checkbox"`, so Tab, Space and Enter work as
 * anywhere and a screen reader says ticked or not), and one button that sends
 * the ticked labels joined by `, `. An option that means "none of these"
 * (`isNoneOption`) clears the others when ticked, and is cleared when another
 * is. A typed other answer goes in the same message, after the ticked ones.
 * Once answered, the options the message named keep their tick.
 */
function MultiSelectBlock({ block, m, onSend, answer, disabled }: BlockProps & { block: Extract<DaptiBlock, { type: 'dcb-select' }> }) {
  const [picked, setPicked] = useState<string[]>(() => block.options.filter((o) => o.current).map((o) => o.label));
  const [other, setOther] = useState('');
  const answered = answer !== null;
  const named = answered ? multiSelectLabels(block.options, answer) : null;
  // A typed answer (not a list of labels) still reads as answered: its own label, if it is one.
  const shown = answered ? (named ?? block.options.filter((o) => o.label === answer.trim()).map((o) => o.label)) : picked;
  const toggle = (label: string) => {
    setPicked((list) => {
      if (list.includes(label)) return list.filter((l) => l !== label);
      if (isNoneOption(label)) return [label];
      return [...list.filter((l) => !isNoneOption(l)), label];
    });
  };
  const typed = block.allowOther ? other.trim() : '';
  // The card's order, never the order of the clicks: the message reads like the card.
  const chosen = block.options.map((o) => o.label).filter((l, i, all) => picked.includes(l) && all.indexOf(l) === i);
  const message = [...chosen, ...(typed ? [typed] : [])].join(DCB_MULTI_SEPARATOR);
  const count = chosen.length + (typed ? 1 : 0);
  const submit = () => {
    if (!disabled && message) onSend(message);
  };
  return (
    <Frame type={block.type}>
      {block.question ? <p className="font-semibold text-foreground">{block.question}</p> : null}
      {answered ? null : (
        <p className="mt-0.5 text-xs text-muted-foreground" data-testid="dapti-multi-hint">
          {m.choice.multiHint}
        </p>
      )}
      <div className="mt-3 flex flex-col gap-2" role="group" aria-label={block.question || undefined} data-testid="dapti-multi-select">
        {block.options.map((o) => {
          const on = shown.includes(o.label);
          return (
            <button
              key={o.label}
              type="button"
              role="checkbox"
              aria-checked={on}
              disabled={disabled}
              data-testid="dapti-select-option"
              data-none={isNoneOption(o.label) || undefined}
              onClick={() => toggle(o.label)}
              className={cn(optionClass(on), answered && !on && 'opacity-50')}
            >
              {/* The box: empty, or ticked. The button itself is the checkbox for assistive tech. */}
              <span
                aria-hidden
                className={cn(
                  'flex h-5 w-5 shrink-0 items-center justify-center rounded-md border',
                  on ? 'border-foreground bg-foreground text-background' : 'border-foreground/40 bg-background',
                )}
              >
                {on ? <i className="pi pi-check" style={{ fontSize: 11 }} /> : null}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block">{o.label}</span>
                {o.description ? <span className="block text-xs font-normal text-muted-foreground">{o.description}</span> : null}
              </span>
            </button>
          );
        })}
      </div>
      {answered ? null : (
        <form
          className={cn(DAPTI_ACTIONS, 'mt-3')}
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {block.allowOther ? (
            <input
              value={other}
              onChange={(e) => {
                setOther(e.target.value);
                // Something typed is an answer: "none" no longer is.
                if (e.target.value.trim()) setPicked((list) => list.filter((l) => !isNoneOption(l)));
              }}
              disabled={disabled}
              placeholder={m.otherPlaceholder}
              aria-label={m.otherPlaceholder}
              data-testid="dapti-multi-other"
              className="h-11 w-full min-w-0 rounded-xl border border-border bg-background px-3 text-base sm:text-sm"
            />
          ) : null}
          <button
            type="submit"
            disabled={disabled || !message}
            data-testid="dapti-multi-confirm"
            className={daptiButton('primary', 'w-full sm:w-auto')}
          >
            {count ? t(m.choice.multiConfirmCount, { count: String(count) }) : m.choice.multiConfirm}
          </button>
        </form>
      )}
    </Frame>
  );
}

function SelectBlock(props: BlockProps & { block: Extract<DaptiBlock, { type: 'dcb-select' }> }) {
  return props.block.multiple ? <MultiSelectBlock {...props} /> : <SingleSelectBlock {...props} />;
}

function SingleSelectBlock({ block, m, onSend, answer, disabled, cardLocale }: BlockProps & { block: Extract<DaptiBlock, { type: 'dcb-select' }> }) {
  const [other, setOther] = useState('');
  const answered = answer !== null;
  // Fonts, colors or logos: each option drawn as what it sets (`lib/dapti/choice-preview.ts`).
  const choice = resolveChoice(block);
  if (choice?.kind === 'logo') {
    return (
      <Frame type={block.type}>
        {block.question ? <p className="mb-3 font-semibold text-foreground">{block.question}</p> : null}
        <LogoChoice choice={{ ...choice, kind: 'logo' }} question={block.question} m={m} onSend={onSend} answer={answer} disabled={disabled} />
      </Frame>
    );
  }
  // A format, background or cover card: each option a small moving picture of the form.
  const motion = choice && isMotionKind(choice.kind) ? { ...choice, kind: choice.kind } : null;
  return (
    <Frame type={block.type}>
      {block.question ? <p className="mb-3 font-semibold text-foreground">{block.question}</p> : null}
      {motion ? (
        <MotionChoiceGrid choice={motion} question={block.question} m={m} onSend={onSend} answer={answer} disabled={disabled} />
      ) : choice && (choice.kind === 'font' || choice.kind === 'color') ? (
        <ChoiceGrid
          choice={{ ...choice, kind: choice.kind }}
          question={block.question}
          m={m}
          locale={cardLocale ?? null}
          onSend={onSend}
          answer={answer}
          disabled={disabled}
        />
      ) : (
      <div className="flex flex-col gap-2" role="group" aria-label={block.question || undefined}>
        {block.options.map((o) => (
          <button
            key={o.label}
            type="button"
            disabled={disabled}
            aria-pressed={answer === o.label}
            data-testid="dapti-select-option"
            onClick={() => onSend(o.label)}
            className={optionClass(answer === o.label)}
          >
            <span className="min-w-0 flex-1">
              <span className="block">{o.label}</span>
              {o.description ? <span className="block text-xs font-normal text-muted-foreground">{o.description}</span> : null}
            </span>
            {answer === o.label ? <i aria-hidden className="pi pi-check shrink-0" style={{ fontSize: 12 }} /> : null}
          </button>
        ))}
      </div>
      )}
      {block.allowOther && !answered ? (
        <form
          className="mt-2 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (other.trim()) onSend(other.trim());
          }}
        >
          <input
            value={other}
            onChange={(e) => setOther(e.target.value)}
            disabled={disabled}
            placeholder={m.otherPlaceholder}
            aria-label={m.otherPlaceholder}
            className="h-11 min-w-0 flex-1 rounded-xl border border-border bg-background px-3 text-base sm:text-sm"
          />
          <button
            type="submit"
            disabled={disabled || !other.trim()}
            aria-label={m.send}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:bg-muted disabled:text-muted-foreground"
          >
            <i aria-hidden className="pi pi-arrow-up" style={{ fontSize: 14 }} />
          </button>
        </form>
      ) : null}
    </Frame>
  );
}

function TemplateSelectBlock({ block, onSend, answer, disabled }: BlockProps & { block: Extract<DaptiBlock, { type: 'dcb-template-select' }> }) {
  return (
    <Frame type={block.type}>
      {block.question ? <p className="mb-3 font-semibold text-foreground">{block.question}</p> : null}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="group" aria-label={block.question || undefined}>
        {block.options.map((o) => {
          const selected = answer === o.label;
          return (
            <button
              key={o.label}
              type="button"
              disabled={disabled}
              aria-pressed={selected}
              data-testid="dapti-select-option"
              onClick={() => onSend(o.label)}
              className={cn(optionClass(selected), answer !== null && !selected && 'opacity-50')}
            >
              {/* The block's icon paths belong to the Dapta app; an initial stands in for them. */}
              <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-muted font-semibold text-foreground">
                {o.label.slice(0, 1)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{o.label}</span>
                {o.description ? <span className="block text-xs font-normal text-muted-foreground">{o.description}</span> : null}
              </span>
            </button>
          );
        })}
      </div>
    </Frame>
  );
}

/** A web address in a card's text: http(s), up to the next space. */
const URL_IN_TEXT = /https?:\/\/[^\s<>"']+/g;

/** An address without the punctuation that ends the sentence around it (a closing bracket only when unbalanced). */
function trimUrl(raw: string): string {
  let url = raw;
  for (;;) {
    const last = url.slice(-1);
    if (/[.,;:!?'"]/.test(last)) url = url.slice(0, -1);
    else if (last === ')' && url.split('(').length < url.split(')').length) url = url.slice(0, -1);
    else if (last === ']' && url.split('[').length < url.split(']').length) url = url.slice(0, -1);
    else if (last === '}' && url.split('{').length < url.split('}').length) url = url.slice(0, -1);
    else return url;
  }
}

/**
 * A card's text with its web addresses as links, each on one line that ends
 * in an ellipsis when it is wider than the card. A trailing period or comma
 * stays text. A public form or page of this app is the same link as in the
 * answer's text (`DaptiInlineLink`): its slug, a copy icon after it.
 */
function Linkified({ text }: { text: string }) {
  const links = useDaptiLinks();
  // The text between the addresses, and each address with where it starts.
  const pieces: (string | { url: string; start: number })[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_IN_TEXT)) {
    const start = match.index ?? 0;
    const url = trimUrl(match[0]);
    pieces.push(text.slice(last, start), { url, start });
    last = start + url.length;
  }
  pieces.push(text.slice(last));
  const parts: ReactNode[] = [];
  pieces.forEach((piece, i) => {
    if (typeof piece === 'string') {
      if (piece) parts.push(piece);
      return;
    }
    const { url, start } = piece;
    const publicLink = links ? publicLinkOf(url, links.origin) : null;
    if (publicLink && links) {
      // The brackets and punctuation touching it ("(", ").") go with it, so
      // the line never breaks between them, as in the answer's text.
      const before = parts.length && typeof parts[parts.length - 1] === 'string' ? (parts[parts.length - 1] as string) : '';
      const lead = LINK_LEAD.exec(before)?.[0];
      if (lead) parts[parts.length - 1] = before.slice(0, -lead.length);
      const after = pieces[i + 1];
      let trail = typeof after === 'string' ? LINK_TRAIL.exec(after)?.[0] : undefined;
      // Only punctuation before the next address: an opening quote at its
      // end belongs to that address, not this one.
      if (trail && trail === after && typeof pieces[i + 2] === 'object') trail = trail.replace(/["'“‘]+$/, '') || undefined;
      if (trail) pieces[i + 1] = (after as string).slice(trail.length);
      parts.push(<DaptiInlineLink key={start} link={publicLink} label={publicLink.slug} setup={links} lead={lead} trail={trail} />);
      return;
    }
    parts.push(
      <a
        key={start}
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        title={url}
        data-testid="dapti-card-link"
        className="inline-block max-w-full truncate align-bottom font-medium text-signal-ink underline decoration-signal-ink/40 underline-offset-2 hover:decoration-signal-ink"
      >
        {url}
      </a>,
    );
  });
  return <>{parts}</>;
}

/**
 * When a card's button was last clicked, or when the status line holding
 * keyboard focus was last taken away. The card is drawn again after a click
 * (the message stops being the last one, so its box changes), its state is
 * lost with it, and the status line drawn in its place reads this to know it
 * should take keyboard focus.
 */
let answeredAt = 0;
const markAnswered = () => {
  answeredAt = Date.now();
};

/**
 * What became of a card the person already answered: one quiet line where its
 * buttons were, on the card text's left edge and at its size. Nothing on it
 * looks like a button, so nothing reads as still clickable.
 */
function StatusRow({ icon, children, tone, claimFocus = false }: { icon: string; children: ReactNode; tone?: 'danger'; claimFocus?: boolean }) {
  const ref = useRef<HTMLParagraphElement | null>(null);
  // The clicked button is gone: keyboard focus lands here, not on the page.
  // Only a confirm card's line claims it: every other card of the same
  // message reads as answered too, and must not take it first. Decided in a
  // layout effect, not while rendering: when the card is drawn again, the
  // cleanup of the line it replaces (below) runs first, in the same commit,
  // and hands the focus over through `answeredAt`.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!claimFocus || !el) return;
    if (Date.now() - answeredAt < 3000) {
      answeredAt = 0;
      const active = document.activeElement;
      if (!active || active === document.body) {
        el.tabIndex = -1;
        el.focus({ preventScroll: true });
      }
    }
    // Taken away while it holds focus: the line drawn in its place takes it
    // over. A layout cleanup runs while the line is still on the page.
    return () => {
      if (document.activeElement === el) markAnswered();
    };
  }, [claimFocus]);
  return (
    <p
      ref={ref}
      role="status"
      data-testid="dapti-confirm-outcome"
      className={cn('mt-3 flex items-start gap-2 text-sm', tone === 'danger' ? 'text-destructive' : 'text-muted-foreground')}
    >
      <i aria-hidden className={cn('pi mt-[0.3em] shrink-0', icon)} style={{ fontSize: 12 }} />
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </p>
  );
}

function Fields({ fields }: { fields: { label: string; value: string }[] }) {
  if (!fields.length) return null;
  return (
    <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
      {fields.map((f, i) => (
        <div key={i} className="contents">
          <dt className="text-muted-foreground">{f.label}</dt>
          <dd className="min-w-0 [overflow-wrap:anywhere] text-foreground">
            <Linkified text={f.value} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Dapti's long Cancel on a publish card, in either language ("Descartar
 * cambios", "Descartar los cambios", "Discard changes", "Discard draft"...):
 * the card says it in one word (`confirmCard.discard`).
 */
const DISCARD_CHANGES = /^(descartar|discard)\b/i;

function ConfirmBlock({
  block,
  m,
  onSend,
  disabled,
  confirmState = 'open',
  confirmChoice = null,
  conversationFormId,
  cardLocale,
}: BlockProps & { block: Extract<DaptiBlock, { type: 'dcb-confirm' }> }) {
  const confirm = block.confirm || m.confirmDefault;
  // The discard button of a publish card sends an order no model reads as
  // "do nothing" (issue #261), in the card's language; when the card does not
  // say, its label does. Any other card's Cancel sends `Cancelo`.
  const cancelMessage =
    isPublishCard(block) && confirmNoKind(block) === 'discard'
      ? discardMessageFor(cardLocale ?? (/^discard\b/i.test(block.cancel.trim()) ? 'en' : 'es'))
      : CANCEL_MESSAGE;
  // "Descartar cambios" fits beside Publicar on a phone only as "Descartar";
  // the message it sends is the same whatever the button reads.
  const cancel =
    isPublishCard(block) && DISCARD_CHANGES.test(block.cancel.trim())
      ? m.confirmCard.discard
      : block.cancel || m.confirmCard.cancel;
  const danger = block.tone === 'danger';
  // The button the person chose, named only when Dapti gave it a name.
  // A discard still working (or stopped) names the Discard button, not Publish.
  const chosen = (confirmChoice === 'discard' ? block.cancel : block.confirm).trim();
  const say = (plain: string, named: string) => (chosen ? t(named, { label: chosen }) : plain);
  const c = m.confirmCard;
  const description = block.description ? (
    <p className="mt-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">
      <Linkified text={block.description} />
    </p>
  ) : (
    <Fields fields={block.fields} />
  );
  // A publish card still open shows what it publishes; once answered, the
  // draft it pictured is gone (published or thrown away), so the pictures go too.
  // Only the last card of a conversation is open, so the conversation's form
  // (the one its last turn edited) is the one a card naming none is about.
  const publishFormId = confirmState === 'open' ? publishCardFormId(block, conversationFormId) : null;
  // A tap on the open card shows the form, on the screen its pictures are of.
  // A card that does not say which form (and the conversation touched several)
  // pictures none, and opens the preview on the one it holds.
  const opener = useFormOpener();
  const openAt = useRef<string | null>(null);
  // A form deleted since (an old conversation) has nothing to open.
  const [gone, setGone] = useState(false);
  const markGone = useCallback(() => setGone(true), []);
  const openId = confirmState === 'open' && opener && isPublishCard(block) && !gone ? (publishFormId ?? opener.activeFormId) : null;
  const openForm = openId ? () => opener?.open(openId, publishFormId ? openAt.current : null) : null;
  // Answered: the buttons give way to one line that says what became of it.
  const outcome =
    confirmState === 'running' ? (
      <StatusRow claimFocus icon="pi-spinner pi-spin">{say(c.running, c.runningWith)}</StatusRow>
    ) : confirmState === 'confirmed' ? (
      <StatusRow claimFocus icon="pi-check">{say(c.done, c.doneWith)}</StatusRow>
    ) : confirmState === 'cancelled' ? (
      <StatusRow claimFocus icon="pi-times">{c.cancelled}</StatusRow>
    ) : confirmState === 'discarded' ? (
      <StatusRow claimFocus icon="pi-trash">{c.discarded}</StatusRow>
    ) : confirmState === 'answered' ? (
      <StatusRow claimFocus icon="pi-comment">{c.answered}</StatusRow>
    ) : confirmState === 'kept' ? (
      <StatusRow claimFocus icon="pi-file-edit">{c.kept}</StatusRow>
    ) : confirmState === 'uncertain' ? (
      <StatusRow claimFocus icon="pi-exclamation-circle">{say(c.uncertain, c.uncertainWith)}</StatusRow>
    ) : confirmState === 'failed' ? (
      <StatusRow claimFocus icon="pi-exclamation-circle" tone="danger">
        {say(c.failed, c.failedWith)}
      </StatusRow>
    ) : null;
  const confirmButton = (
    <button
      key="confirm"
      type="button"
      // A deleted form has no draft to publish or discard.
      disabled={disabled || gone}
      data-testid="dapti-confirm-accept"
      onClick={() => {
        markAnswered();
        onSend(`${CONFIRM_PREFIX}${confirm}`);
      }}
      className={daptiButton(danger ? 'danger' : 'primary')}
    >
      {confirm}
    </button>
  );
  const cancelButton = (
    <button
      key="cancel"
      type="button"
      disabled={disabled || gone}
      data-testid="dapti-confirm-cancel"
      onClick={() => {
        markAnswered();
        onSend(cancelMessage);
      }}
      className={daptiButton('secondary')}
    >
      {cancel}
    </button>
  );
  return (
    <Frame type={block.type} confirmState={confirmState} tone={danger ? 'danger' : undefined} onOpen={openForm}>
      <p className="font-semibold text-foreground [overflow-wrap:anywhere]">{block.title}</p>
      {/* Dapti's words. An open publish card hands them to its pictures, which
          show the design rows in their place when the draft changes the
          color, the font or the logo, and keep them otherwise. */}
      {publishFormId ? (
        <PublishPreview formId={publishFormId} m={m} description={description} onOpen={openForm} openAt={openAt} onGone={markGone} />
      ) : (
        <>
          {description}
          {openForm ? <OpenFormButton label={m.renders.openForm} onClick={openForm} className="mt-3" /> : null}
        </>
      )}
      {outcome ?? (
        // Open, or stale (both buttons, disabled, neither chosen). A
        // destructive card puts Cancel first.
        <div className={DAPTI_ACTIONS}>
          {danger ? [cancelButton, confirmButton] : [confirmButton, cancelButton]}
        </div>
      )}
    </Frame>
  );
}

function LinkButton({ href, children, external }: { href: string; children: ReactNode; external?: boolean }) {
  return (
    <a
      href={href}
      {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      className={daptiButton('secondary', 'mt-4')}
    >
      {children}
      <i aria-hidden className={`pi ${external ? 'pi-arrow-up-right' : 'pi-arrow-right'}`} style={{ fontSize: 12 }} />
    </a>
  );
}

function CardBlock({ block, m, origin }: BlockProps & { block: Extract<DaptiBlock, { type: 'dcb-card' }> }) {
  const href = inAppPath(block.link, origin);
  return (
    <Frame type={block.type}>
      <p className="font-semibold text-foreground [overflow-wrap:anywhere]">{block.title}</p>
      {block.subtitle ? <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{block.subtitle}</p> : null}
      {block.description ? (
        <p className="mt-2 text-sm text-foreground/90 [overflow-wrap:anywhere]">
          <Linkified text={block.description} />
        </p>
      ) : (
        <Fields fields={block.fields} />
      )}
      {href ? <LinkButton href={href}>{block.linkLabel || m.open}</LinkButton> : null}
    </Frame>
  );
}

function PhoneInputBlock({ block, m, onSend, answer, disabled }: BlockProps & { block: Extract<DaptiBlock, { type: 'dcb-phone-input' }> }) {
  const countries = (block.allowedCountries.length ? block.allowedCountries : Object.keys(DIAL_CODES)).filter((c) => DIAL_CODES[c]);
  const [country, setCountry] = useState(countries[0] ?? 'CO');
  const [number, setNumber] = useState('');
  const [invalid, setInvalid] = useState(false);
  const submit = () => {
    const digits = number.replace(/\D/g, '');
    if (digits.length < 6 || digits.length > 14) {
      setInvalid(true);
      return;
    }
    onSend(`${DIAL_CODES[country] ?? ''}${digits}`);
  };
  return (
    <Frame type={block.type}>
      <p className="mb-3 font-semibold text-foreground">{block.label || m.phoneLabel}</p>
      {answer !== null ? (
        <StatusRow icon="pi-check">{answer}</StatusRow>
      ) : (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <select
            value={country}
            onChange={(e) => setCountry(e.target.value)}
            disabled={disabled}
            aria-label={m.phoneCountry}
            className="h-11 shrink-0 rounded-xl border border-border bg-background px-2 text-base sm:text-sm"
          >
            {countries.map((c) => (
              <option key={c} value={c}>
                {c} {DIAL_CODES[c]}
              </option>
            ))}
          </select>
          <input
            type="tel"
            inputMode="tel"
            value={number}
            onChange={(e) => {
              setNumber(e.target.value);
              setInvalid(false);
            }}
            disabled={disabled}
            aria-label={m.phoneNumber}
            aria-invalid={invalid || undefined}
            className="h-11 min-w-0 flex-1 rounded-xl border border-border bg-background px-3 text-base sm:text-sm"
          />
          <button
            type="submit"
            disabled={disabled || !number.trim()}
            aria-label={m.send}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:bg-muted disabled:text-muted-foreground"
          >
            <i aria-hidden className="pi pi-arrow-up" style={{ fontSize: 14 }} />
          </button>
        </form>
      )}
      {invalid ? <p className="mt-2 text-sm text-destructive">{m.phoneInvalid}</p> : null}
    </Frame>
  );
}

function ContextPanelBlock({ block, m, origin }: BlockProps & { block: Extract<DaptiBlock, { type: 'dcb-context-panel' }> }) {
  // The side panel comes later; for now the block is the fallback card the
  // narrow layout always uses: its label and a link to the page.
  const href = block.loading ? null : inAppPath(block.route, origin);
  return (
    <Frame type={block.type}>
      <p className="flex items-center gap-2 font-semibold text-foreground">
        {block.loading ? <i aria-hidden className="pi pi-spinner pi-spin" style={{ fontSize: 14 }} /> : null}
        {block.label}
      </p>
      {block.loading ? <p className="mt-1 text-sm text-muted-foreground">{m.panelLoading}</p> : null}
      {href ? <LinkButton href={href}>{m.open}</LinkButton> : null}
    </Frame>
  );
}

function UpgradeBlock({ block, m, onSend, answer, disabled, daptaUrl }: BlockProps & { block: Extract<DaptiBlock, { type: 'dcb-upgrade' }> }) {
  return (
    <Frame type={block.type}>
      <p className="flex items-center gap-2 font-semibold text-foreground">
        <i aria-hidden className="pi pi-bolt" style={{ fontSize: 14 }} />
        {m.upgradeTitle}
      </p>
      <p className="mt-1 text-sm text-muted-foreground">{m.upgradeBody}</p>
      <div className={cn(DAPTI_ACTIONS, 'empty:hidden')}>
        {daptaUrl && answer === null ? (
          <a
            href={daptaUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={daptiButton('primary')}
          >
            {m.upgradeMax}
          </a>
        ) : null}
        {answer !== null ? null : (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onSend(block.continueMessage || m.upgradeLiteMessage, { liteUpgradeAck: true })}
            className={daptiButton('secondary')}
          >
            {m.upgradeLite}
          </button>
        )}
      </div>
      {/* Chosen: the line says so, where a pressed-looking button stayed before. */}
      {answer !== null ? <StatusRow icon="pi-check">{m.upgradeChosen}</StatusRow> : null}
    </Frame>
  );
}

/**
 * "Do it with Dapti": opens Dapta in a new tab with the request already sent
 * to Dapti there. The tab opens on the click itself (a tab opened after an
 * await is a popup the browser blocks), then goes to the link this app's route
 * answers. When the request could not be stored, Dapta opens alone; when Dapta
 * cannot be opened at all, the empty tab closes. Either way the card then
 * shows the whole request with a Copy button. Nothing is copied on its own: by
 * then the new tab has focus and browsers refuse a clipboard write from a page
 * in the background, so the copy waits for a click on this page. A blocked
 * tab leaves a link to tap instead.
 */
function HandoffButton({ prompt, m, label }: { prompt: string; m: DaptiMessages; label: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [href, setHref] = useState<string | null>(null);
  const [fallback, setFallback] = useState(false);
  const open = async () => {
    if (busy) return;
    setBusy(true);
    setFallback(false);
    const tab = window.open('', '_blank');
    // The new page must not reach back into this one.
    if (tab) tab.opener = null;
    const link = await requestDaptaHandoff(prompt);
    if (link.url) {
      if (tab) tab.location.href = link.url;
      else setHref(link.url);
    } else {
      tab?.close();
    }
    if (link.fallback) {
      setFallback(true);
      if (link.url) toast.toast(m.cards.handoffNoRequest);
      else toast.error(m.cards.handoffFailed);
    }
    setBusy(false);
  };
  const copy = async () => {
    const copied = await copyHandoffPrompt(prompt);
    if (copied) toast.toast(m.cards.handoffCopied);
    else toast.error(m.cards.handoffNotCopied);
  };
  return (
    <>
      <div className={DAPTI_ACTIONS}>
        <button
          type="button"
          onClick={() => void open()}
          disabled={busy}
          aria-busy={busy || undefined}
          data-testid="dapti-handoff-open"
          className={daptiButton('primary')}
        >
          {busy ? <i aria-hidden className="pi pi-spinner pi-spin" style={{ fontSize: 12 }} /> : null}
          {busy ? m.cards.handoffOpening : label}
          {busy ? null : <i aria-hidden className="pi pi-arrow-up-right" style={{ fontSize: 12 }} />}
        </button>
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className={daptiButton('secondary')}
          >
            {m.handoffOpen}
            <i aria-hidden className="pi pi-arrow-up-right" style={{ fontSize: 12 }} />
          </a>
        ) : null}
      </div>
      {fallback ? (
        <div data-testid="dapti-handoff-fallback" className="mt-3 rounded-xl border border-border bg-muted/40 p-3">
          <p
            data-testid="dapti-handoff-fallback-prompt"
            className="select-all whitespace-pre-wrap break-words text-sm text-foreground"
          >
            {prompt}
          </p>
          <button
            type="button"
            onClick={() => void copy()}
            data-testid="dapti-handoff-copy"
            className={daptiButton('secondary', 'mt-3')}
          >
            <i aria-hidden className="pi pi-copy" style={{ fontSize: 12 }} />
            {m.cards.handoffCopy}
          </button>
        </div>
      ) : null}
    </>
  );
}

/** The request a Dapta-only block hands to Dapti in Dapta, in the person's language. */
function legacyHandoffPrompt(source: DcbType, name: string, m: DaptiMessages): string {
  const agent = name ? t(m.cards.handoffAgentNamed, { name }) : m.cards.handoffAgent;
  const template =
    source === 'dcb-web-call'
      ? m.cards.handoffPromptWebCall
      : source === 'dcb-phone-call'
        ? m.cards.handoffPromptPhoneCall
        : m.cards.handoffPromptSequence;
  return t(template, { agent });
}

function HandoffBlock({ block, m, daptaUrl, daptaHandoff }: BlockProps & { block: Extract<DaptiBlock, { type: 'dapta-handoff' }> }) {
  return (
    <Frame type={block.source}>
      <p className="font-semibold text-foreground">{block.name ? t(m.handoffTitleNamed, { name: block.name }) : m.handoffTitle}</p>
      <p className="mt-1 text-sm text-muted-foreground">{m.handoffBody}</p>
      {daptaHandoff ? (
        <HandoffButton prompt={legacyHandoffPrompt(block.source, block.name, m)} m={m} label={m.handoffOpen} />
      ) : daptaUrl ? (
        <LinkButton href={daptaUrl} external>
          {m.handoffOpen}
        </LinkButton>
      ) : null}
    </Frame>
  );
}

/** Something only Dapta does: the Dapta mark, what Dapti there will do, the request, and the button. */
function DaptaHandoffBlock({ block, m, daptaHandoff }: BlockProps & { block: Extract<DaptiBlock, { type: 'dcb-dapta-handoff' }> }) {
  return (
    <Frame type={block.type}>
      <div className="flex items-start gap-3">
        <DaptaMark width={28} height={28} className="mt-0.5 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="break-words font-semibold text-foreground">{block.title}</p>
          <p className="mt-1 truncate text-sm text-muted-foreground" title={block.prompt} data-testid="dapti-handoff-prompt">
            {block.prompt}
          </p>
        </div>
      </div>
      {daptaHandoff ? <HandoffButton prompt={block.prompt} m={m} label={m.cards.handoffAction} /> : null}
    </Frame>
  );
}

/**
 * The words this app adds to a card (its default buttons, "Current", the line
 * an answered card leaves), in the language the card or the answer around it
 * is written in when it says so clearly (`blockLocale`, `textLocale`): Dapti
 * answers in the person's language, which may not be the platform's.
 * Otherwise the platform's, as handed in.
 */
export function daptiMessagesIn(locale: Locale | null | undefined, m: DaptiMessages): DaptiMessages {
  if (!locale) return m;
  const wanted = getMessages(locale).admin.home.dapti;
  // Already in that language: the messages handed in, as they are.
  return m.confirmCard.cancel === wanted.confirmCard.cancel && m.choice.current === wanted.choice.current ? m : wanted;
}

/** The language a card speaks: the answer's around it, else its own words', else the conversation's. */
export function daptiCardLocale(block: DaptiBlock, answerLocale?: Locale | null, conversationLocale?: Locale | null): Locale | null {
  return answerLocale ?? blockLocale(block) ?? conversationLocale ?? null;
}

/** What the person's bubble says for the click of a confirm card, in the card's words. */
export function daptiConfirmReplyText(reply: DaptiConfirmReply, m: DaptiMessages): string {
  const c = m.confirmCard;
  switch (reply.kind) {
    case 'confirm':
      return reply.label ? t(c.replyConfirm, { label: reply.label }) : c.done;
    case 'discard':
      return c.replyDiscard;
    case 'keep':
      return c.replyKeep;
    default:
      return c.replyCancel;
  }
}

/** One Dapti block in dForms' look: white card, ink text, the signal green for what is chosen. */
export function DaptiBlockView(given: BlockProps) {
  // The language Dapti answered in first (a card often names a form written
  // in another language); a card with no text around it says its own.
  const locale = daptiCardLocale(given.block, given.answerLocale, given.conversationLocale);
  const props = { ...given, cardLocale: locale, m: daptiMessagesIn(locale, given.m) };
  const { block } = props;
  switch (block.type) {
    case 'dcb-select':
      return <SelectBlock {...props} block={block} />;
    case 'dcb-template-select':
      return <TemplateSelectBlock {...props} block={block} />;
    case 'dcb-confirm':
      return <ConfirmBlock {...props} block={block} />;
    case 'dcb-card':
      return <CardBlock {...props} block={block} />;
    case 'dcb-phone-input':
      return <PhoneInputBlock {...props} block={block} />;
    case 'dcb-context-panel':
      return <ContextPanelBlock {...props} block={block} />;
    case 'dcb-upgrade':
      return <UpgradeBlock {...props} block={block} />;
    case 'dapta-handoff':
      return <HandoffBlock {...props} block={block} />;
    case 'dcb-dapta-handoff':
      return <DaptaHandoffBlock {...props} block={block} />;
    case 'dcb-metrics':
      return (
        <Frame type={block.type}>
          <MetricsBody block={block} m={props.m} onSend={(text) => props.onSend(text)} disabled={props.disabled} />
        </Frame>
      );
    case 'dcb-responses':
      return (
        <Frame type={block.type}>
          <ResponsesBody block={block} m={props.m} />
        </Frame>
      );
  }
}

/**
 * A block still streaming in: the card's outline, what is coming in words,
 * and placeholder lines roughly the size of the card, so the chat does not
 * jump when it lands. The half-written YAML never shows.
 */
export function DaptiPendingBlock({ type, m }: { type: string; m: DaptiMessages }) {
  const confirm = type === 'dcb-confirm';
  const options = type === 'dcb-select' || type === 'dcb-template-select';
  const label = confirm ? m.confirmCard.preparingConfirm : options ? m.confirmCard.preparingOptions : m.confirmCard.preparing;
  return (
    <div
      role="status"
      data-testid="dapti-block-pending"
      data-dcb-type={type}
      className="mt-3 rounded-2xl border border-dashed border-border bg-card p-4 first:mt-0"
    >
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <i aria-hidden className="pi pi-spinner pi-spin" style={{ fontSize: 12 }} />
        {label}
      </p>
      <div aria-hidden className="mt-3 flex flex-col gap-2">
        <span className="h-3 w-3/5 animate-pulse rounded-full bg-muted" />
        {options ? (
          <>
            <span className="h-11 w-full animate-pulse rounded-xl bg-muted" />
            <span className="h-11 w-full animate-pulse rounded-xl bg-muted" />
          </>
        ) : (
          <span className="h-3 w-4/5 animate-pulse rounded-full bg-muted" />
        )}
        {confirm ? (
          <span className="mt-2 flex gap-2">
            <span className="h-11 w-28 animate-pulse rounded-full bg-muted" />
            <span className="h-11 w-24 animate-pulse rounded-full bg-muted" />
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** A block this app does not draw: its text, as written, never dropped. */
export function DaptiRawBlock({ type, text }: { type: string; text: string }) {
  return (
    <p
      data-testid="dapti-raw-block"
      data-dcb-type={type}
      className="mt-2 whitespace-pre-wrap break-words font-sans text-[15px] leading-6 text-foreground/90 first:mt-0"
    >
      {text}
    </p>
  );
}
