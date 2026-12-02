'use client';

import { useState, type ReactNode } from 'react';
import { t, type FormsMessages } from '@quill/shared';
import { inAppPath, type DaptiBlock } from '@/lib/dapti/dcb';
import { cn } from '@/lib/cn';

export type DaptiMessages = FormsMessages['admin']['home']['dapti'];

/**
 * What a `dcb-confirm` sends. Dapti's skills key on these exact words in every
 * language (they are part of its block protocol, not copy), so they are never
 * translated.
 */
export const CONFIRM_PREFIX = 'Confirmo: ';
export const EDIT_MESSAGE = 'Quiero editar';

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
  /** The Dapta app, for the blocks only it can complete; null hides their button. */
  daptaUrl: string | null;
  /** This app's origin, to accept a block link written as a full URL. */
  origin?: string;
}

function Frame({ type, children, className }: { type: string; children: ReactNode; className?: string }) {
  return (
    <div data-testid="dapti-block" data-dcb-type={type} className={cn('mt-3 rounded-2xl border border-border bg-card p-4 first:mt-0', className)}>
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

function SelectBlock({ block, m, onSend, answer, disabled }: BlockProps & { block: Extract<DaptiBlock, { type: 'dcb-select' }> }) {
  const [other, setOther] = useState('');
  const answered = answer !== null;
  return (
    <Frame type={block.type}>
      {block.question ? <p className="mb-3 font-semibold text-foreground">{block.question}</p> : null}
      <div className="flex flex-col gap-2" role="group" aria-label={block.question || undefined}>
        {block.options.map((o) => (
          <button
            key={o.label}
            type="button"
            disabled={disabled}
            aria-pressed={answer === o.label}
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

function Fields({ fields }: { fields: { label: string; value: string }[] }) {
  if (!fields.length) return null;
  return (
    <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
      {fields.map((f, i) => (
        <div key={i} className="contents">
          <dt className="text-muted-foreground">{f.label}</dt>
          <dd className="break-words text-foreground">{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function ConfirmBlock({ block, m, onSend, answer, disabled }: BlockProps & { block: Extract<DaptiBlock, { type: 'dcb-confirm' }> }) {
  const confirm = block.confirm || m.confirmDefault;
  const cancel = block.cancel || m.cancelDefault;
  const confirmed = answer !== null && answer.startsWith(CONFIRM_PREFIX.trim());
  const edited = answer !== null && !confirmed;
  return (
    <Frame type={block.type}>
      <p className="font-semibold text-foreground">{block.title}</p>
      {block.description ? (
        <p className="mt-1 text-sm text-muted-foreground">{block.description}</p>
      ) : (
        <Fields fields={block.fields} />
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={disabled}
          onClick={() => onSend(`${CONFIRM_PREFIX}${confirm}`)}
          className={cn(
            'inline-flex h-10 items-center gap-2 rounded-full px-4 text-sm font-semibold',
            confirmed ? 'bg-signal text-signal-foreground' : 'bg-primary text-primary-foreground disabled:bg-muted disabled:text-muted-foreground',
          )}
        >
          {confirmed ? <i aria-hidden className="pi pi-check" style={{ fontSize: 12 }} /> : null}
          {confirm}
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onSend(EDIT_MESSAGE)}
          className={cn(
            'inline-flex h-10 items-center rounded-full border px-4 text-sm font-semibold',
            edited ? 'border-foreground text-foreground' : 'border-border text-foreground enabled:hover:bg-accent disabled:opacity-60',
          )}
        >
          {cancel}
        </button>
      </div>
    </Frame>
  );
}

function LinkButton({ href, children, external }: { href: string; children: ReactNode; external?: boolean }) {
  return (
    <a
      href={href}
      {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      className="mt-3 inline-flex h-10 items-center gap-2 rounded-full border border-border px-4 text-sm font-semibold text-foreground hover:bg-accent"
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
      <p className="font-semibold text-foreground">{block.title}</p>
      {block.subtitle ? <p className="text-sm text-muted-foreground">{block.subtitle}</p> : null}
      {block.description ? (
        <p className="mt-2 text-sm text-foreground/90">{block.description}</p>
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
        <p className="flex items-center gap-2 text-sm text-foreground">
          <i aria-hidden className="pi pi-check" style={{ fontSize: 12 }} />
          {answer}
        </p>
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
      <div className="mt-3 flex flex-wrap gap-2">
        {daptaUrl ? (
          <a
            href={daptaUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-10 items-center rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground"
          >
            {m.upgradeMax}
          </a>
        ) : null}
        <button
          type="button"
          disabled={disabled}
          onClick={() => onSend(block.continueMessage || m.upgradeLiteMessage, { liteUpgradeAck: true })}
          className={cn(
            'inline-flex h-10 items-center rounded-full border px-4 text-sm font-semibold',
            answer !== null ? 'border-foreground text-foreground' : 'border-border text-foreground enabled:hover:bg-accent disabled:opacity-60',
          )}
        >
          {m.upgradeLite}
        </button>
      </div>
    </Frame>
  );
}

function HandoffBlock({ block, m, daptaUrl }: BlockProps & { block: Extract<DaptiBlock, { type: 'dapta-handoff' }> }) {
  return (
    <Frame type={block.source}>
      <p className="font-semibold text-foreground">{block.name ? t(m.handoffTitleNamed, { name: block.name }) : m.handoffTitle}</p>
      <p className="mt-1 text-sm text-muted-foreground">{m.handoffBody}</p>
      {daptaUrl ? (
        <LinkButton href={daptaUrl} external>
          {m.handoffOpen}
        </LinkButton>
      ) : null}
    </Frame>
  );
}

/** One Dapti block in dForms' look: white card, ink text, the signal green for what is chosen. */
export function DaptiBlockView(props: BlockProps) {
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
  }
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
