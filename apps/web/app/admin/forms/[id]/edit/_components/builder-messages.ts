/**
 * The redesigned builder's message catalog (EN + ES). Co-located with the editor
 * because the redesign adds a large, editor-only string set; keeping it here (one
 * file, both locales) avoids threading dozens of keys through the shared i18n
 * catalog in three places. The Design tab still reuses the shared `editor.cover`
 * / `editor.preview` strings (see `messages.ts`); everything the new Build /
 * Logic / Results surfaces need lives here. Language policy: EN/ES parity for
 * every user-facing string (the live-chat exception does not apply to product UI).
 */

export interface BuilderMessages {
  shell: {
    back: string;
    formNamePlaceholder: string;
    tabBuild: string;
    tabLogic: string;
    tabDesign: string;
    /** Opens the form's responses (the Submissions page); a link, not an editor section. */
    tabResults: string;
    saved: string;
    saving: string;
    draft: string;
    saveError: string;
    /** Saved, except one integration that was left out (it is NOT saved). */
    savedPartial: string;
    /** A save that could not reach the server is being retried automatically. */
    retrying: string;
    /** Banner offering to restore work recovered from the local crash backup. */
    recoveryTitle: string;
    recoveryBody: string;
    recoveryRestore: string;
    recoveryDiscard: string;
    /** The server refused a save because the form was written elsewhere since
     *  this editor loaded it (another person, another tab, Dapti). */
    conflict: string;
    conflictTitle: string;
    conflictBody: string;
    conflictReload: string;
    conflictOverwrite: string;
    /** The same banner when Dapti, in another tab of this browser, just wrote the form. */
    conflictTitleDapti: string;
    conflictBodyDapti: string;
    conflictReloadDapti: string;
    /** "See saved version" could not read the form; nothing on screen changed. */
    conflictLoadFailed: string;
    /** Recovery banner after "See saved version": this tab's edits were set aside. */
    setAsideTitle: string;
    setAsideBody: string;
    setAsideRestore: string;
    /** A clean builder found a newer version somewhere else and now shows it. */
    freshLoaded: string;
    /** The same toast when the change came from Dapti in another tab of this browser. */
    freshLoadedDapti: string;
    preview: string;
    publish: string;
    publishing: string;
    published: string;
    questions: string;
    addQuestion: string;
    /** "Question {n} of {total} · editing live" */
    questionOfTotal: string;
    editingLive: string;
    desktop: string;
    mobile: string;
    settings: string;
    copyLink: string;
    /** Embed-in-your-site dialog (iframe snippet + auto-height script). */
    embed: string;
    embedTitle: string;
    embedIntro: string;
    embedCopy: string;
    embedCopied: string;
    copied: string;
    openForm: string;
    /**
     * QR code dialog: the public link as a scannable code for print and
     * screens, with PNG and SVG downloads. Same URL Copy link copies.
     */
    qr: string;
    qrTitle: string;
    qrIntro: string;
    /**
     * The form was never published (its live version has no steps): what its
     * link, embed and QR code show until the first publish.
     */
    notLive: string;
    qrAlt: string;
    qrDownloadPng: string;
    qrDownloadSvg: string;
    qrPngFailed: string;
    /**
     * Rename-the-public-link dialog. Its own control beside Copy link, because
     * the link is the thing being changed and this is where people look at it.
     */
    renameLink: string;
    renameTitle: string;
    renameIntro: string;
    renameLabel: string;
    renameSave: string;
    renameSaving: string;
    renameCancel: string;
    renameTaken: string;
    renameInvalid: string;
    renameTooLong: string;
    renameFailed: string;
    /** Accessible name for the per-tab contextual toolbar (topbar row 2). */
    toolbar: string;
  };
  /**
   * The per-question logic dialog (F0): ONE place holding a step's whole
   * routing — when it appears, where it goes next, and (for a scheduler) where
   * a booking leads. Opened from the Build panel, the Logic canvas, and the
   * form-wide Branching dialog, so all three edit the same thing.
   */
  logicDialog: {
    /** Trigger label in the Build panel / canvas hover buttons. */
    open: string;
    /** "Logic: {question}" */
    title: string;
    subtitle: string;
    visibility: string;
    visibilityHint: string;
    routing: string;
    routingHint: string;
    booking: string;
    bookingHint: string;
    /** "Highest possible score before this question: {n}" */
    scoreContext: string;
    /** Shown instead when nothing above this step awards points. */
    scoreContextNone: string;
    /** A step type with no forward-rule surface (free text, message, …). */
    noRouting: string;
    /** Plain-language summary line when the step carries no logic at all. */
    empty: string;
    done: string;
  };
  /** A question's jumps when it sits on a screen of several questions (#200). */
  logic: {
    /** On a question of a screen that carries jump rules. */
    jumpAfterScreen: string;
    /** On a rule whose target is a question inside a screen, not its first. */
    midScreenTarget: string;
    /** On a rule whose target is a later question of its own screen: the form ignores it. */
    ownScreenTarget: string;
  };
  /**
   * F3b — the three FORM-WIDE logic editors, opened from the Logic tab's
   * contextual toolbar. The builder can otherwise only show logic ONE question
   * at a time; these three answer "what does this whole form do?" in one scroll.
   * Copy that already exists under `results.*` is reused rather than restated,
   * so the Results tab and these dialogs can never drift apart.
   */
  branching: {
    /** Trigger label in the Logic tab's contextual toolbar. */
    open: string;
    title: string;
    subtitle: string;
    /** "{n} of {total} questions carry logic." */
    summary: string;
    /** Shown instead when nothing routes yet. */
    summaryNone: string;
    /** Per-step control that hands off to the per-question logic dialog. */
    edit: string;
    /** aria-label for that control — `{question}` names which step it opens. */
    editAria: string;
    /** The form has no questions at all, so there is nothing to route. */
    empty: string;
    /**
     * Operand for a catch-all `goto` (stored as the value `*`). Printing the
     * raw `*` as if it were an answer the respondent could give is a lie; a
     * scheduler's catch-all fires on a booking, not on an answer at all.
     */
    anyAnswer: string;
    anyBooking: string;
    /**
     * R7 — the inline "Always go to" row every question carries. It edits the
     * catch-all rule; "next in order" means NO rule stored, which is the
     * engine's default walk.
     */
    alwaysGoTo: string;
    nextInOrder: string;
    endOfForm: string;
  };
  scoring: {
    open: string;
    title: string;
    subtitle: string;
    /** "Max {n}" — the ceiling this ONE question can contribute. */
    stepMax: string;
    /** A choice question with no options yet: nothing to attach points to. */
    noOptions: string;
    /** Why the points are shown but frozen while form-level scoring is off. */
    inert: string;
  };
  outcomes: {
    open: string;
    title: string;
    subtitle: string;
  };
  badges: {
    /** V5-QA — marks a step respondents never see. */
    hidden: string;
    contact: string;
    logic: string;
    /** "{n} rules" */
    rules: string;
    /** "1 rule" */
    ruleOne: string;
  };
  /** The partial-submit-point marker in the question spine (Typeform parity). */
  partial: {
    /** Marker-row label ("Partial submit point"). */
    label: string;
    /** Dashed "+ Partial submit point" affordance at the spine bottom. */
    add: string;
    /** aria-label of the marker's remove (×) button. */
    remove: string;
    /** aria-label of the marker's drag grip. */
    move: string;
    /** aria-label of the info toggle on the marker row. */
    info: string;
    /** Popover: what reaching this point captures. */
    tipCapture: string;
    /** Popover: how a partial is stored/upgraded. */
    tipStored: string;
    /** Lead-capture nudge: email question present but no threshold set. */
    suggestEmail: string;
    /** The nudge's one-click action label. */
    suggestEmailAction: string;
    /** Popover: privacy nudge about collecting unfinished answers. */
    tipNotify: string;
    /** Popover: where partials appear in the admin. */
    tipWhere: string;
    /** Popover, only while spam protection holds partials: saved, not sent. */
    tipCaptcha: string;
    /** Popover extra line when the marker sits after the LAST question. */
    tipAfterLast: string;
    /** One-line pointer left in the Design tab (the select moved to the spine). */
    designNote: string;
  };
  /**
   * Screens: several questions on one slides screen (#200). Joined from the
   * spine or from the question's settings; never offered on one page.
   */
  screens: {
    /** The spine's boundary control and the settings switch: join the question above. */
    join: string;
    /** The spine's boundary control on a joined boundary: split it here. */
    split: string;
    /** Above a screen's rows in the spine, on its frame in Logic and in the map. {n} {count} */
    chip: string;
    /** Why a scheduler, a reveal screen or a file upload cannot join (the gallery's names). */
    soloType: string;
    /** Why a hidden question cannot join. */
    hidden: string;
    /** Why a question cannot join a full screen. {max} */
    max: string;
    /** Why a question with no shown question above it cannot join anything. */
    first: string;
    /** Under the hidden switch of a question on a screen: hiding takes it off. */
    hiddenLeaves: string;
    /** On a question whose show or hide rule reads a question of its own screen. */
    liveNote: string;
  };
  /** The question's Behavior switches, where a screen changes their wording (#200). */
  behavior: {
    /** "Show reveal after" on a question of a screen: it plays after the screen. */
    revealAfterScreen: string;
    /** Its hint there: the card goes after the screen's last question. */
    revealAfterScreenHint: string;
  };
  canvas: {
    /** "Question {n}" */
    questionN: string;
    titlePlaceholder: string;
    descriptionPlaceholder: string;
    optionPlaceholder: string;
    addOption: string;
    next: string;
    submit: string;
    /** "{n} pts" */
    pts: string;
    messagePlaceholder: string;
    /** File step preview: the drop zone's own call to action. */
    filePlaceholder: string;
    /** The reveal card's in-place copy editing + "plays for {ms} ms" caption. */
    revealHeadlinePlaceholder: string;
    revealSubtitlePlaceholder: string;
    revealPlays: string;
    /** Vertical layout: where the reveal actually plays (page-canvas block). */
    revealVerticalNote: string;
    /**
     * The canvas card a dCal scheduler shows before an event type is picked.
     * It stands where `schedulerUnset` does for Calendly, and says what dCal
     * is rather than only that nothing is configured: this is the first place
     * most authors will meet it.
     */
    schedulerDcalSetupTitle: string;
    schedulerDcalSetupBody: string;
    schedulerDcalSetupPointOne: string;
    schedulerDcalSetupPointTwo: string;
    schedulerDcalSetupPick: string;
    schedulerDcalSetupCreate: string;
    /** V6 — the scheduler's live Calendly embed on the canvas. */
    schedulerUnset: string;
    schedulerNote: string;
    schedulerLoading: string;
    schedulerLoadError: string;
    /** Name-step preview defaults — MUST mirror the shared catalog's
     *  `renderer.name.*` so the canvas shows exactly what publishes. */
    nameFirstPlaceholder: string;
    nameLastPlaceholder: string;
    /** One page: a name step with field labels hides its title on the form. */
    nameLabelsTitleHidden: string;
    /** A checkbox step's text, before the author writes any. */
    checkboxPlaceholder: string;
    /** Under the checkbox text field while it is empty. */
    checkboxTextEmpty: string;
    /** What an empty checkbox says on the form when it has no description either. */
    checkboxDefault: string;
  };
  settings: {
    /** A reveal STEP owns its copy here — there is no form-level reveal. */
    revealSection: string;
    revealHeadline: string;
    revealSubtitle: string;
    revealDuration: string;
    revealDurationHint: string;
    revealHint: string;
    revealPrewarm: string;
    revealPrewarmHint: string;
    /** How the interstitial is drawn — loader style, scales, accent flood. */
    revealLook: string;
    revealLoader: string;
    revealLoaderHint: string;
    revealLoaderSpinner: string;
    revealLoaderBar: string;
    revealLoaderVersus: string;
    revealLoaderNone: string;
    revealLoaderSize: string;
    revealTextSize: string;
    revealSizeSm: string;
    revealSizeMd: string;
    revealSizeLg: string;
    revealSizeXl: string;
    revealAccentBackground: string;
    revealAccentBackgroundHint: string;
    revealVersusYou: string;
    revealVersusMatch: string;
    revealVersusStatus: string;
    revealVersusStatusHint: string;
    revealVersusStatusReset: string;
    revealVersusHint: string;
    /** V6 — the scheduler STEP picks a Calendly event type here. */
    schedulerSection: string;
    schedulerHint: string;
    schedulerEventType: string;
    schedulerPickPlaceholder: string;
    schedulerLoading: string;
    schedulerConnect: string;
    schedulerConnectCta: string;
    /** The list request failed (network, API down): not "connect", a retry. */
    schedulerListError: string;
    schedulerRetry: string;
    /** Whose event types the picker lists — `{email}` is the connected Calendly user. */
    schedulerScopedTo: string;
    /** The picker's last option: configure the step by pasting the event's link. */
    schedulerOtherEvent: string;
    schedulerLinkLabel: string;
    schedulerLinkPlaceholder: string;
    schedulerLinkHint: string;
    schedulerLinkInvalid: string;
    /** No-token state: the way in without connecting. */
    schedulerLinkInstead: string;
    /** Autofill hint when the step was configured by link (no custom questions known). */
    schedulerMapLinkHint: string;
    schedulerShowDetails: string;
    schedulerMapTitle: string;
    schedulerMapHint: string;
    schedulerMapPickFirst: string;
    schedulerMapName: string;
    schedulerMapEmail: string;
    /** dCal's booking form asks for notes by itself, where Calendly's does not. */
    schedulerMapNotes: string;
    /**
     * Beside the Notes row while it is on Automatic: Automatic fills it only
     * from an answer keyed `notes`, which nothing else on screen says.
     */
    schedulerMapNotesAuto: string;
    schedulerMapAuto: string;
    /**
     * dCal, the third provider. It needs no connected credential: the author's
     * own session lists their event types, so there is no "connect" state
     * here, only "you have none yet".
     */
    /**
     * The section hint under dCal. `schedulerHint` names Calendly, so reusing
     * it here told an author picking dCal to pick a Calendly event.
     */
    schedulerDcalHint: string;
    /**
     * Whose list it is, dCal's rule. `schedulerScopedTo` states Calendly's
     * ("owns or hosts", and team events only when that user is a host), which
     * is not how dCal scopes it: the author's own events, plus their teams'.
     */
    schedulerDcalScopedTo: string;
    schedulerProvider: string;
    schedulerProviderCalendly: string;
    schedulerProviderDcal: string;
    schedulerDcalWorkspace: string;
    /** No event type in THIS workspace. The two ways out follow. */
    schedulerDcalEmpty: string;
    /** Only shown when the author actually has another workspace to switch to. */
    schedulerDcalEmptySwitch: string;
    /** Opens dCal's event-type editor in a new tab. */
    schedulerDcalCreate: string;
    /** Re-reads the list, for when they come back from creating one. */
    schedulerDcalRefresh: string;
    schedulerDcalRefreshing: string;
    /** dCal is not configured for this deployment, or it forwards no session to dCal. */
    schedulerDcalUnavailable: string;
    /** dCal refused the author's session (401/403): signing in again is the fix. */
    schedulerDcalSignIn: string;
    /** The author has no dCal booking page yet; the link below sets one up. */
    schedulerDcalNoPage: string;
    schedulerDcalNoPageLink: string;
    /** dCal did not answer, or answered with an error. A retry follows. */
    schedulerDcalError: string;
    /** A team event, so the author can tell it from their own: `{team}` is its name. */
    schedulerDcalTeam: string;
    /** V6 — where the form goes once the respondent books. */
    schedulerAfter: string;
    schedulerAfterHint: string;
    schedulerAfterContinue: string;
    schedulerAfterSubmit: string;
    title: string;
    questionType: string;
    required: string;
    /** A checkbox step: its inline `[text](https://...)` links. */
    checkboxLinks: string;
    checkboxLinksHint: string;
    checkboxLinkText: string;
    checkboxLinkUrl: string;
    checkboxLinkAdd: string;
    checkboxLinkRemove: string;
    options: string;
    addOption: string;
    /** How a choice question lays its options out: a list, or a card grid. */
    optionLayout: string;
    optionLayoutHint: string;
    optionLayoutList: string;
    optionLayoutCards: string;
    logic: string;
    addRule: string;
    scoring: string;
    scoringHint: string;
    /** V5-B2 — the per-question switch is inert while the form-level one is off. */
    scoringFormOff: string;
    /** Shown near the toggle when scoring is on but no points are assigned yet. */
    scoringZeroHint: string;
    contactHint: string;
    /** The collapsible Advanced group + what it says when shut. */
    advancedTitle: string;
    badgeDynamic: string;
    badgeEndsForm: string;
    badgeHidden: string;
    badgeRenamedKey: string;
    badgeScored: string;
    badgeDefault: string;
    /** The URL parameter that prefills this question (informational). */
    prefillTitle: string;
    prefillHint: string;
    prefillReadOnly: string;
    prefillCopy: string;
    prefillCopied: string;
    prefillUtmWarning: string;
    /** Ghost text inside an empty input (text/email/textarea/dropdown). */
    placeholder: string;
    placeholderHint: string;
    placeholderEmpty: string;
    /** One page only: full or half width (two halves share a row). */
    width: string;
    widthHint: string;
    widthFull: string;
    widthHalf: string;
    /** A value the answer starts with; anything in the URL wins over it. */
    defaultAnswer: string;
    defaultAnswerHint: string;
    defaultAnswerPlaceholder: string;
    delete: string;
    deleteConfirm: string;
    empty: string;
  };
  /** The `@` recall-information picker + `[token]` authoring warnings. */
  richText: {
    toolbarLabel: string;
    bold: string;
    italic: string;
    strike: string;
    heading: string;
    bulletList: string;
    orderedList: string;
    quote: string;
    link: string;
    image: string;
    recall: string;
    linkPlaceholder: string;
    imageUrlPlaceholder: string;
    apply: string;
    removeLink: string;
    cancel: string;
    uploadImage: string;
    orPasteUrl: string;
    uploading: string;
    uploadFailed: string;
    uploadTooLarge: string;
    uploadWrongType: string;
    urlInvalid: string;
    pasteHint: string;
    uploadUnavailable: string;
    imageAlt: string;
    imageAltPlaceholder: string;
  };
  tokens: {
    hint: string;
    pickerLabel: string;
    pickerEmpty: string;
    pickerNoMatch: string;
    /** `{token}` is replaced with the bracketed token, e.g. `[firstname]`. */
    warnLater: string;
    warnUnknown: string;
    /** V5-A5 — bare `@key` that never became a token; `{fixed}` is `[key]`. */
    warnRaw: string;
  };
  /** Per-question HubSpot "Map to" section in the settings panel. */
  hubspot: {
    title: string;
    mapTo: string;
    mapToHint: string;
    /** The unmap option in the property picker. */
    none: string;
    saving: string;
    saved: string;
    saveError: string;
    loadError: string;
    retry: string;
    /** Connected account, but no enabled HubSpot destination on this form. */
    notEnabled: string;
    configureInConnect: string;
    /** No account-level HubSpot connection at all. */
    notConnected: string;
    goToIntegrations: string;
    /** No HubSpot connection: it is connected on this form's Connect tab. */
    connectInConnect: string;
    /** The form has nothing that can identify a contact. */
    needsEmail: string;
    /** A booking would supply the address, but its provider is not connected. */
    schedulerDisconnected: string;
    /** A SCHEDULER step maps several booking facts, not one answer. */
    bookingIntro: string;
    /** Why the meeting time arrives as text, and where a real date lives. */
    bookingStartHint: string;
    /** Why the invitee's email is not in the list. */
    bookingEmailNote: string;
  };
  rules: {
    ifAnswerIs: string;
    then: string;
    chooseValue: string;
    jumpTo: string;
    skipToEnd: string;
    showQuestion: string;
    hideQuestion: string;
    chooseQuestion: string;
    add: string;
    remove: string;
    firstMatchWins: string;
    /** "jump to {target}" */
    jumpToTarget: string;
  };
  gallery: {
    title: string;
    search: string;
    groupContact: string;
    groupChoice: string;
    groupText: string;
    groupContent: string;
    hint: string;
    close: string;
    noResults: string;
    /** Vertical layout: why the reveal tile is off once the form has one. */
    revealVerticalTaken: string;
    /** Why the file tile is unavailable: this deployment stores no files. */
    fileStorageOff: string;
    items: Record<GalleryItemId, { title: string; desc: string }>;
  };
  map: {
    title: string;
    start: string;
    branchLegend: string;
    endLegend: string;
    /** "{n} branches" */
    branches: string;
    otherwise: string;
    end: string;
    result: string;
    thankYou: string;
    /** "Redirect → {url}" */
    redirect: string;
    /** "If {value} → skip to end" */
    skipEdge: string;
    /** "If {value} → {target}" */
    jumpEdge: string;
    empty: string;
    /** Caption under the Start node. */
    startHint: string;
    /** Caption on the default ("no rule matched") path so the flow is traceable. */
    otherwiseHint: string;
    /** Pill on a question that only shows when a show/hide condition holds. */
    conditional: string;
    /** V5-B4 — the show/hide rules spelled out on the map. */
    condShowIf: string;
    condHideIf: string;
    condIn: string;
    condEq: string;
    condGt: string;
    condLt: string;
    condBetween: string;
    condAnd: string;
    condBlank: string;
    /** Name for the reserved running-score condition source. */
    condScore: string;
    condMissingField: string;
    /** V5-QA — this step's rules mean it can never be shown. */
    neverAppears: string;
    /** Small kicker above a scored outcome node. */
    outcomeKicker: string;
    /**
     * The Logic canvas viewport controls (F3a). They live under `map.*` with the
     * rest of the flow-view copy so the read-only map and the interactive canvas
     * keep one vocabulary.
     */
    zoomIn: string;
    zoomOut: string;
    zoomFit: string;
    autoArrange: string;
    /** Muted footer hint: how to move a node / pan the canvas. */
    dragHint: string;
  };
  results: {
    pointsTitle: string;
    /** "Each answer adds to a score. Highest possible: {n}." */
    pointsHint: string;
    /** V5-QA — the same line while scoring is off (no total to promise). */
    pointsHintOff: string;
    endTitle: string;
    endHint: string;
    addRange: string;
    rangeLabel: string;
    rangeLabelPlaceholder: string;
    /** Caption over the range's lower bound. */
    rangeFrom: string;
    /** Caption over the range's upper bound. */
    rangeTo: string;
    /** Shown in place of the top range's upper bound, which is deliberately open. */
    rangeOpenEnded: string;
    /** Why that top bound cannot be typed. */
    rangeOpenEndedHelp: string;
    /** Refusal when a bound would make two ranges share a score. `{label}` `{range}` */
    rangeOverlap: string;
    /** Refusal when a range would end below where it starts. */
    rangeInverted: string;
    /** Scores no range covers — allowed, but said out loud. `{ranges}` */
    rangeGapNote: string;
    thankYouMessage: string;
    redirect: string;
    redirectPlaceholder: string;
    messagePlaceholder: string;
    remove: string;
    scoringOff: string;
    enableScoring: string;
    /** "{min}+" and "{min}–{max}" handled in code */
    andAbove: string;
    noQuestions: string;
  };
  empty: {
    title: string;
    subtitle: string;
    /** Legacy inline "or start from scratch" affordance (kept for compatibility). */
    scratch: string;
    /** Title of the blank-canvas option presented first. */
    scratchTitle: string;
    /** One-line description under the blank-canvas option. */
    scratchDesc: string;
    /** Section-divider label above the template cards. */
    templatesLabel: string;
    templates: Record<TemplateId, { name: string; desc: string; meta: string }>;
  };
}

export type GalleryItemId =
  | 'name'
  | 'email'
  | 'phone'
  | 'single'
  | 'multiple'
  | 'dropdown'
  | 'short'
  | 'long'
  | 'url'
  | 'slider'
  | 'file'
  | 'message'
  | 'reveal'
  | 'scheduler'
  | 'checkbox';

export type TemplateId = 'lead' | 'contact' | 'feedback' | 'rsvp';

const en: BuilderMessages = {
  shell: {
    back: 'Forms',
    formNamePlaceholder: 'Untitled form',
    tabBuild: 'Build',
    tabLogic: 'Logic',
    tabDesign: 'Design',
    tabResults: 'Results',
    saved: 'Saved',
    saving: 'Saving…',
    draft: 'Draft',
    saveError: 'Not saved',
    savedPartial: 'Partly saved',
    retrying: 'Retrying…',
    recoveryTitle: 'Unsaved changes recovered',
    recoveryBody:
      'This form has edits from a previous session that never reached the server. Restore them, or keep the saved version?',
    recoveryRestore: 'Restore edits',
    recoveryDiscard: 'Discard',
    conflict: 'Saved elsewhere',
    conflictTitle: 'This form changed somewhere else',
    conflictBody:
      'Someone else, another tab or Dapti saved this form while you were editing. Your edits here are not saved yet.',
    conflictReload: 'See saved version',
    conflictOverwrite: 'Keep mine (replaces the other version)',
    conflictTitleDapti: 'Dapti changed this form while you were editing',
    conflictBodyDapti: 'Your edits here are not saved yet.',
    conflictReloadDapti: "See Dapti's version",
    conflictLoadFailed: 'Could not load the saved version. Try again.',
    setAsideTitle: 'Your edits were set aside',
    setAsideBody: 'You are seeing the saved version. Restore your edits to replace it, or discard them.',
    setAsideRestore: 'Restore my edits',
    freshLoaded: 'This form changed somewhere else. Showing the latest version.',
    freshLoadedDapti: 'Dapti changed this form. Showing the latest version.',
    preview: 'Preview',
    publish: 'Publish',
    publishing: 'Publishing…',
    published: 'Published',
    questions: 'Questions',
    addQuestion: 'Add question',
    questionOfTotal: 'Question {n} of {total}',
    editingLive: 'editing live',
    desktop: 'Desktop',
    mobile: 'Mobile',
    settings: 'Settings',
    copyLink: 'Copy link',
    embed: 'Embed',
    embedTitle: 'Embed this form on your site',
    embedIntro:
      'Paste this snippet into your page. The form loads inside it and grows to fit its content. The script keeps the height in sync, so there is never an inner scrollbar, and tells the form which page it is on: the address, its UTM parameters and, when the page runs your HubSpot tracking code, the HubSpot visit.',
    embedCopy: 'Copy snippet',
    embedCopied: 'Copied',
    copied: 'Copied',
    openForm: 'Open form',
    qr: 'QR code',
    qrTitle: 'QR code for this form',
    notLive: 'Not published yet: until you publish, this link only says the form is not published, and nobody can answer it.',
    qrIntro:
      'Print it on a flyer or put it on a slide. Scanning it opens the same link Copy link gives you, and it keeps working if you edit the link later.',
    qrAlt: 'QR code that opens this form',
    qrDownloadPng: 'Download PNG',
    qrDownloadSvg: 'Download SVG',
    qrPngFailed: 'Could not create the PNG. Try the SVG instead.',
    renameLink: 'Edit link',
    renameTitle: 'Edit this form\u2019s link',
    renameIntro:
      'Links you already shared keep working: they redirect here. Printed QR codes, campaign emails and embeds on other sites are safe.',
    renameLabel: 'Link',
    renameSave: 'Save link',
    renameSaving: 'Saving',
    renameCancel: 'Cancel',
    renameTaken: 'Another form in this workspace is already using that link.',
    renameInvalid: 'Use lowercase letters, numbers and hyphens, up to 80 characters.',
    renameTooLong: 'That link is too long. Keep it under 80 characters.',
    renameFailed: 'Could not save the link. Try again.',
    toolbar: 'Tools',
  },
  logicDialog: {
    open: 'Edit logic',
    title: 'Logic: {question}',
    subtitle: 'Decide when this question appears and where it leads next.',
    visibility: 'When this question appears',
    visibilityHint: 'Leave both empty and it always appears.',
    routing: 'Where the answer leads',
    routingHint: 'The first matching rule wins; anything else continues in order.',
    booking: 'After a booking',
    bookingHint: 'Where a respondent lands once they book a slot.',
    scoreContext: 'Highest possible score before this question: {n}',
    scoreContextNone: 'No question above this one awards points, so a score rule would always read 0.',
    noRouting: 'This question type has no answer values to branch on. Use the visibility rules above.',
    empty: 'No logic yet. This question always appears and continues in order.',
    done: 'Done',
  },
  logic: {
    jumpAfterScreen: 'This jump happens when the respondent leaves this screen.',
    midScreenTarget: 'This jump lands mid-screen, so it opens the whole screen.',
    ownScreenTarget: 'This jump points inside its own screen, so it is ignored and the form continues in order.',
  },
  branching: {
    open: 'Branching',
    title: 'Branching',
    subtitle: 'Every question in order. Change where each one leads, right here.',
    summary: '{n} of {total} questions carry logic.',
    summaryNone: 'No question carries logic yet. Everyone walks the same path.',
    edit: 'Edit',
    editAria: 'Edit the logic for {question}',
    empty: 'Add a question first: there is nothing to route yet.',
    anyAnswer: 'any answer',
    anyBooking: 'any booking',
    alwaysGoTo: 'Always go to',
    nextInOrder: 'Next question in order',
    endOfForm: 'End of the form',
  },
  scoring: {
    open: 'Scoring',
    title: 'Scoring',
    subtitle: 'Every point value in the form, editable here. A negative number subtracts.',
    stepMax: 'Max {n}',
    noOptions: 'No options yet. Add some to award points.',
    inert:
      'Scoring is off, so none of these points are awarded. They are kept exactly as they are: turn scoring on to use them again.',
  },
  outcomes: {
    open: 'Outcomes',
    title: 'Outcomes',
    subtitle: 'Score ranges mapped to what a respondent sees at the end. The first matching range wins.',
  },
  badges: {
    hidden: 'Hidden',
    contact: 'Contact',
    logic: 'Logic',
    rules: '{n} rules',
    ruleOne: '1 rule',
  },
  partial: {
    label: 'Partial submit point',
    add: 'Partial submit point',
    remove: 'Remove partial submit point',
    move: 'Move partial submit point',
    info: 'About the partial submit point',
    tipCapture:
      'Captures respondents’ answers once they reach this point, even if they never finish the form.',
    tipStored:
      'Each partial is stored as a submission and upgraded in place if the respondent completes the form.',
    suggestEmail:
      'This form asks for an email, but answers are only saved at the end. Capture the lead as soon as they share their email: even if they never finish.',
    suggestEmailAction: 'Capture after the email question',
    tipNotify: 'Consider letting respondents know their answers may be collected before they submit.',
    tipWhere: 'View them in Submissions with the “Partial” filter.',
    tipCaptcha: 'With spam protection on, partial answers are saved but not sent to integrations.',
    tipAfterLast: 'After the last question it never fires. The final submit already captures everything.',
    designNote: 'Configured in the question list on the Build tab: look for the “Partial submit point” card.',
  },
  screens: {
    join: 'Show on the same screen as the question above',
    split: 'Start a new screen here',
    chip: 'Screen {n} · {count} questions',
    soloType: 'Schedulers, reveal screens and file uploads always get a screen of their own.',
    hidden: 'Hidden questions are never shown, so they don’t join a screen.',
    max: 'A screen holds up to {max} questions.',
    first: 'No question is shown above this one, so there is no screen to join.',
    hiddenLeaves: 'Hiding it also takes it off its screen.',
    liveNote:
      'This question depends on an answer on the same screen, so it appears and disappears while they answer.',
  },
  behavior: {
    revealAfterScreen: 'Show a reveal screen after this screen',
    revealAfterScreenHint:
      'Adds a reveal card right after the last question of this screen. Turning it off removes that card. Edit its copy by selecting the card.',
  },
  canvas: {
    questionN: 'Question {n}',
    titlePlaceholder: 'Type your question…',
    checkboxPlaceholder: 'I accept the privacy policy',
    checkboxTextEmpty: 'Write the text that goes beside the box here. While it is empty, the form shows the description as that text.',
    checkboxDefault: 'I agree',
    descriptionPlaceholder: 'Add a description (optional)',
    optionPlaceholder: 'Option',
    addOption: 'Add option',
    next: 'Next',
    submit: 'Submit',
    pts: '{n} pts',
    messagePlaceholder: 'Write your message…',
    filePlaceholder: 'Choose a file',
    revealHeadlinePlaceholder: 'Reviewing your answers…',
    revealSubtitlePlaceholder: 'Add a line of reassurance (optional)',
    revealPlays: 'Plays for {ms} ms, then the form continues on its own.',
    revealVerticalNote: 'Plays once, after Submit, before the result.',
    schedulerDcalSetupTitle: 'Book the meeting without leaving the form',
    schedulerDcalSetupBody:
      'dCal is Dapta\u2019s own scheduler. Pick one of your event types and its booking page runs right here, inside this question.',
    schedulerDcalSetupPointOne: 'Nothing to connect: your own account already lists your event types.',
    schedulerDcalSetupPointTwo: 'Their name and email carry over, so nobody types them twice.',
    schedulerDcalSetupPick: 'Pick an event type',
    schedulerDcalSetupCreate: 'Create one in dCal',
    schedulerUnset: 'No event type picked yet',
    schedulerNote: 'Respondents pick a time here. Booking answers this question and moves the form on.',
    schedulerLoading: 'Loading the calendar…',
    schedulerLoadError: 'The calendar could not load. Check the event type is still available.',
    nameFirstPlaceholder: 'First name',
    nameLastPlaceholder: 'Last name',
    nameLabelsTitleHidden: 'Hidden on the form: each field shows its own label.',
  },
  settings: {
    title: 'Question settings',
    questionType: 'Question type',
    required: 'Required',
    checkboxLinks: 'Links in the text',
    checkboxLinksHint: 'Type [text](https://...) in the checkbox text, or add it here.',
    checkboxLinkText: 'Link text',
    checkboxLinkUrl: 'URL',
    checkboxLinkAdd: 'Add link',
    checkboxLinkRemove: 'Remove link',
    options: 'Options',
    addOption: 'Add option',
    optionLayout: 'Show options as',
    optionLayoutHint:
      'Each option can carry an emoji or initials in both layouts. Cards lay them out in a centred grid and are the only layout that can show a logo.',
    optionLayoutList: 'List',
    optionLayoutCards: 'Cards',
    logic: 'Logic',
    addRule: 'Add rule',
    revealSection: 'Reveal screen',
    revealHeadline: 'Headline',
    revealSubtitle: 'Subtitle',
    revealDuration: 'Duration (ms)',
    revealDurationHint: 'How long it plays, 500–30000 ms. Default: 2200.',
    revealHint:
      'Plays here, then the form continues on its own. Drag the card in the list to move it. Both lines accept [field] tokens.',
    revealPrewarm: 'Pre-warm the booking embed',
    revealPrewarmHint: 'Loads the outcome’s booking calendar while this screen plays.',
    revealLook: 'Look',
    revealLoader: 'Loader',
    revealLoaderHint: 'What animates while the screen plays.',
    revealLoaderSpinner: 'Spinner',
    revealLoaderBar: 'Bar only',
    revealLoaderVersus: 'You vs. match',
    revealLoaderNone: 'No animation',
    revealLoaderSize: 'Loader size',
    revealTextSize: 'Text size',
    revealSizeSm: 'Small',
    revealSizeMd: 'Medium',
    revealSizeLg: 'Large',
    revealSizeXl: 'Huge',
    revealAccentBackground: 'Flood with the accent',
    revealAccentBackgroundHint:
      'Paints the whole screen in the form’s accent color, so the interstitial reads as a moment of its own.',
    revealVersusYou: 'Your side’s label',
    revealVersusMatch: 'The match’s label',
    revealVersusStatus: 'Status line',
    revealVersusStatusHint: 'Shown under the match while it plays. Clear it to drop the line.',
    revealVersusStatusReset: 'Use the default wording',
    revealVersusHint: 'Both accept [field] tokens. Empty uses the default wording.',
    schedulerSection: 'Scheduler',
    schedulerHint: 'Pick a Calendly event type. When someone books, it counts as their answer.',
    schedulerEventType: 'Event type',
    schedulerPickPlaceholder: 'Select an event type…',
    schedulerLoading: 'Loading event types…',
    schedulerConnect: 'Connect Calendly in Integrations to pick an event type.',
    schedulerConnectCta: 'Go to Integrations',
    schedulerListError: 'Could not load your event types.',
    schedulerRetry: 'Try again',
    schedulerScopedTo:
      'Showing the event types {email} owns or hosts. A team event only appears if that account is one of its hosts.',
    schedulerOtherEvent: 'Other event: paste its link',
    schedulerLinkLabel: 'Calendly event link',
    schedulerLinkPlaceholder: 'https://calendly.com/team/event, or the embed code',
    schedulerLinkHint:
      'Paste the event page link, or the whole embed code from Calendly. Works for events the connected account cannot see, and without a connection.',
    schedulerLinkInvalid:
      'That is not a Calendly event link. It should look like https://calendly.com/team/event.',
    schedulerLinkInstead: 'Or paste the event link instead',
    schedulerMapLinkHint:
      'Name and email are autofilled. To map this event’s own questions, pick it from the list instead.',
    schedulerShowDetails: 'Show event details',
    schedulerMapTitle: 'Autofill the booking form',
    schedulerMapHint: 'Send answers from earlier questions into the fields this event asks for.',
    schedulerMapPickFirst: 'Pick an event type to see the fields its booking form asks for.',
    schedulerMapName: 'Name',
    schedulerMapEmail: 'Email',
    schedulerMapNotes: 'Notes',
    schedulerMapNotesAuto: 'Automatic fills this only when one of your questions has the key notes.',
    schedulerMapAuto: 'Automatic',
    schedulerAfter: 'After booking',
    schedulerAfterHint: 'What happens once the respondent picks a time.',
    schedulerAfterContinue: 'Continue to the next question',
    schedulerDcalHint: 'Pick a dCal event type. When someone books, it counts as their answer.',
    schedulerDcalScopedTo: 'Showing {email}\u2019s own event types, and their teams\u2019.',
    schedulerProvider: 'Scheduler',
    schedulerProviderCalendly: 'Calendly',
    schedulerProviderDcal: 'dCal',
    schedulerDcalWorkspace: 'Workspace',
    schedulerDcalEmpty: 'This workspace has no event type yet.',
    schedulerDcalEmptySwitch: 'Pick another workspace above, or:',
    schedulerDcalCreate: 'Create one in dCal',
    schedulerDcalRefresh: 'I created it, load the list',
    schedulerDcalRefreshing: 'Loading the list again…',
    schedulerDcalUnavailable: 'dCal is not available on this deployment.',
    schedulerDcalSignIn: 'dCal needs your Dapta sign-in. Sign in again, then come back to this question.',
    schedulerDcalNoPage: 'You do not have a dCal booking page yet. Set it up in dCal, then refresh this list.',
    schedulerDcalNoPageLink: 'Set up your booking page',
    schedulerDcalError: 'dCal could not answer right now. Try again in a moment.',
    schedulerDcalTeam: 'Team: {team}',
    schedulerAfterSubmit: 'Submit the form and show the ending',
    scoring: 'Scoring',
    scoringHint:
      'Counts this question toward the score. Points from the selected option add to the total; set ranges in Results.',
    scoringFormOff: 'Scoring is off for the whole form: turn it on in Results to score individual questions.',
    scoringZeroHint: 'Assign points to your answers to enable ranges.',
    contactHint: 'Contact field: doesn’t affect the score.',
    advancedTitle: 'Advanced settings',
    badgeDynamic: 'Dynamic',
    badgeEndsForm: 'Ends form',
    badgeHidden: 'Hidden',
    badgeRenamedKey: 'Custom key',
    badgeScored: 'Scored',
    badgeDefault: 'Default set',
    prefillTitle: 'Prefill from URL',
    prefillHint: 'Add this parameter to the link and the answer arrives filled in.',
    prefillReadOnly: 'read only',
    prefillCopy: 'Copy',
    prefillCopied: 'Copied',
    prefillUtmWarning:
      'A key starting with utm_ is never read from the URL: those are captured separately as campaign data. Rename the key to make prefill work.',
    placeholder: 'Placeholder',
    placeholderHint: 'Ghost text shown inside the input while it is empty.',
    placeholderEmpty: 'Leave empty for none',
    width: 'Width',
    widthHint: 'On desktop, two half width questions in a row share a line. On phones they stack.',
    widthFull: 'Full',
    widthHalf: 'Half',
    defaultAnswer: 'Default answer',
    defaultAnswerHint: 'Used when the link carries no value. Anything in the URL wins over this.',
    defaultAnswerPlaceholder: 'Leave empty for none',
    delete: 'Delete question',
    deleteConfirm: 'Delete this question?',
    empty: 'Select a question to edit it.',
  },
  richText: {
    toolbarLabel: 'Description formatting',
    bold: 'Bold',
    italic: 'Italic',
    strike: 'Strikethrough',
    heading: 'Heading',
    bulletList: 'Bulleted list',
    orderedList: 'Numbered list',
    quote: 'Quote',
    link: 'Link',
    image: 'Image',
    recall: 'Recall an answer',
    linkPlaceholder: 'https://example.com',
    imageUrlPlaceholder: 'https://example.com/screenshot.png',
    apply: 'Apply',
    removeLink: 'Remove link',
    cancel: 'Cancel',
    uploadImage: 'Upload an image',
    orPasteUrl: 'or paste an image URL',
    uploading: 'Uploading image...',
    uploadFailed: 'The image could not be uploaded. Try again.',
    uploadTooLarge: 'That image is too large.',
    uploadWrongType: 'Use a PNG, JPG, WebP or GIF image.',
    urlInvalid: 'Enter a full https:// address.',
    pasteHint: 'Paste or drop a screenshot to add it.',
    uploadUnavailable: 'Image uploads are not set up here. Add the image by its URL instead.',
    imageAlt: 'Image description',
    imageAltPlaceholder: 'What the image shows, for screen readers',
  },
  tokens: {
    hint: 'Type @ or [field] to insert a previous answer',
    pickerLabel: 'Insert a previous answer',
    pickerEmpty: 'No earlier answers yet. This is the first question.',
    pickerNoMatch: 'No matching fields.',
    warnLater: '“{token}” is asked after this step. It will be empty here.',
    warnUnknown: '“{token}” doesn’t exist in this form.',
    warnRaw: '“{token}” stays as literal text: only {fixed} fills in an answer. Pick the field from the list to insert it.',
  },
  hubspot: {
    title: 'HubSpot',
    mapTo: 'Map to',
    mapToHint: 'This answer updates the selected HubSpot contact property.',
    none: 'None',
    saving: 'Saving…',
    saved: 'Saved',
    saveError: 'Couldn’t save the mapping. Your change was reverted.',
    loadError: 'Couldn’t load the HubSpot mapping.',
    retry: 'Retry',
    notEnabled: 'HubSpot isn’t enabled on this form.',
    configureInConnect: 'Set up in Connect',
    notConnected: 'Connect HubSpot to map answers to contact properties.',
    goToIntegrations: 'Go to Integrations',
    connectInConnect: 'Connect it in the Connect tab',
    needsEmail:
      'This form asks for no email and books nothing, so HubSpot has no way to identify the contact. Nothing mapped here would sync. Add an email question, or a booking step.',
    schedulerDisconnected:
      'The booking step would supply the address, but Calendly is not connected for this account: so the invitee cannot be read back and nothing mapped here will reach HubSpot.',
    bookingIntro: 'A booking produces these. Send each one to a contact property.',
    bookingStartHint:
      'Sent as text, exactly as the booking reported it. For a real HubSpot date property, use the booking sync in Connect.',
    bookingEmailNote:
      'The invitee’s email is the contact key. The booking supplies it, so it is never mapped here.',
  },
  rules: {
    ifAnswerIs: 'If answer is',
    then: 'then',
    chooseValue: 'choose a value',
    jumpTo: 'jump to',
    skipToEnd: 'skip to end',
    showQuestion: 'show',
    hideQuestion: 'hide',
    chooseQuestion: 'choose a question',
    add: 'Add rule',
    remove: 'Remove rule',
    firstMatchWins: 'Rules run top to bottom; the first match wins. Anyone who doesn’t match continues in order.',
    jumpToTarget: 'jump to {target}',
  },
  gallery: {
    title: 'Add a question',
    search: 'Search question types',
    groupContact: 'Contact',
    groupChoice: 'Choice',
    groupText: 'Text',
    groupContent: 'Content',
    hint: 'Picking a type drops the question in and focuses the canvas to edit it.',
    close: 'Close',
    noResults: 'No matching types.',
    revealVerticalTaken: 'Already added. A one-page form plays its reveal once, after Submit.',
    fileStorageOff: 'File uploads are not set up on this deployment.',
    items: {
      name: { title: 'Name', desc: 'Full name field' },
      email: { title: 'Email', desc: 'Validated email' },
      phone: { title: 'Phone', desc: 'Number with country' },
      checkbox: { title: 'Checkbox', desc: 'One box to tick, with links' },
      single: { title: 'Single choice', desc: 'Pick one' },
      multiple: { title: 'Multiple choice', desc: 'Pick several' },
      dropdown: { title: 'Dropdown', desc: 'Compact list' },
      short: { title: 'Short text', desc: 'One line' },
      long: { title: 'Long text', desc: 'Paragraph' },
      url: { title: 'Website', desc: 'Validated URL' },
      slider: { title: 'Slider', desc: 'Rating scale' },
      file: { title: 'File upload', desc: 'A document or image' },
      message: { title: 'Message', desc: 'Text, no input' },
      reveal: { title: 'Reveal screen', desc: 'A short processing pause' },
      scheduler: {
        title: 'Scheduler',
        desc: 'Book a meeting on your calendar',
      },
    },
  },
  map: {
    title: 'Logic map · how answers route through the form',
    start: 'Start',
    branchLegend: 'Branch',
    endLegend: 'End / result',
    branches: '{n} branches',
    otherwise: 'Otherwise',
    end: 'end',
    result: 'Result',
    thankYou: 'Thank you',
    redirect: 'Redirect → {url}',
    skipEdge: 'If {value} → skip to end',
    jumpEdge: 'If {value} → {target}',
    empty: 'Add questions to see how answers route through your form.',
    startHint: 'Respondents start here',
    otherwiseHint: 'if no rule matches, continue in order',
    conditional: 'Conditional',
    condShowIf: 'Show if',
    condHideIf: 'Hide if',
    condIn: 'is any of',
    condEq: 'equals',
    condGt: 'is greater than',
    condLt: 'is less than',
    condBetween: 'is between',
    condAnd: 'and',
    condBlank: '(not set)',
    condScore: 'Score so far',
    condMissingField: 'question deleted',
    neverAppears: 'These rules mean this question never appears.',
    outcomeKicker: 'Ending',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    zoomFit: 'Fit to screen',
    autoArrange: 'Auto-arrange',
    dragHint: 'Drag a card to move it · drag the canvas to pan',
  },
  results: {
    pointsTitle: 'Points',
    pointsHint: 'Each answer adds to a score. Highest possible: {n}.',
    pointsHintOff: 'Scoring is off. No answer adds to a score right now.',
    endTitle: 'What happens at the end',
    endHint: 'Map score ranges to an outcome. The first matching range wins.',
    addRange: 'Add a range',
    rangeLabel: 'Label',
    rangeLabelPlaceholder: 'e.g. You’re a great fit',
    rangeFrom: 'From',
    rangeTo: 'To',
    rangeOpenEnded: 'and up',
    rangeOpenEndedHelp: 'The highest range has no upper bound, so no score is ever left without an outcome.',
    rangeOverlap: '“{label}” already covers {range}. Two ranges can’t claim the same score.',
    rangeInverted: 'A range can’t end below where it starts.',
    rangeGapNote: 'No range covers {ranges}. Those scores see the form’s own ending.',
    thankYouMessage: 'Thank-you message',
    redirect: 'Redirect',
    redirectPlaceholder: 'https://…',
    messagePlaceholder: '“Thanks: we’ll be in touch.”',
    remove: 'Remove range',
    scoringOff: 'Scoring is off. Turn it on to score answers and route by result.',
    enableScoring: 'Enable scoring',
    andAbove: 'and above',
    noQuestions: 'Add scoring questions to set up points.',
  },
  empty: {
    title: 'Let’s build your form',
    subtitle: 'Begin with a blank canvas, or pick a ready-made template to edit live.',
    scratch: 'or start from scratch. Add your first question',
    scratchTitle: 'Start from scratch',
    scratchDesc: 'Begin with a blank canvas and add your own questions.',
    templatesLabel: 'Or choose a template',
    templates: {
      lead: {
        name: 'Lead qualifier',
        desc: 'Score prospects and route hot leads to a booking link.',
        meta: '6 questions · scoring · logic',
      },
      contact: {
        name: 'Contact form',
        desc: 'Name, email and a message: sent to your inbox or CRM.',
        meta: '3 questions · no scoring',
      },
      feedback: {
        name: 'Feedback survey',
        desc: 'Rating scale plus open comments to gauge satisfaction.',
        meta: '4 questions · scale',
      },
      rsvp: {
        name: 'RSVP',
        desc: 'Collect attendance, headcount and dietary notes for an event.',
        meta: '4 questions · logic',
      },
    },
  },
};

const es: BuilderMessages = {
  shell: {
    back: 'Formularios',
    formNamePlaceholder: 'Formulario sin título',
    tabBuild: 'Construir',
    tabLogic: 'Lógica',
    tabDesign: 'Diseño',
    tabResults: 'Resultados',
    saved: 'Guardado',
    saving: 'Guardando…',
    draft: 'Borrador',
    saveError: 'Sin guardar',
    savedPartial: 'Guardado en parte',
    retrying: 'Reintentando…',
    recoveryTitle: 'Cambios sin guardar recuperados',
    recoveryBody:
      'Este formulario tiene cambios de una sesión anterior que nunca llegaron al servidor. ¿Restaurarlos o quedarte con la versión guardada?',
    recoveryRestore: 'Restaurar cambios',
    recoveryDiscard: 'Descartar',
    conflict: 'Guardado en otro lado',
    conflictTitle: 'Este formulario cambió en otro lugar',
    conflictBody:
      'Otra persona, otra pestaña o Dapti guardó este formulario mientras lo editabas. Tus cambios de aquí todavía no están guardados.',
    conflictReload: 'Ver la versión guardada',
    conflictOverwrite: 'Quedarme con lo mío (reemplaza la otra versión)',
    conflictTitleDapti: 'Dapti cambió este formulario mientras lo editabas',
    conflictBodyDapti: 'Tus cambios de aquí todavía no están guardados.',
    conflictReloadDapti: 'Ver la versión de Dapti',
    conflictLoadFailed: 'No se pudo cargar la versión guardada. Inténtalo de nuevo.',
    setAsideTitle: 'Tus cambios quedaron aparte',
    setAsideBody: 'Estás viendo la versión guardada. Restaura tus cambios para reemplazarla, o descártalos.',
    setAsideRestore: 'Restaurar mis cambios',
    freshLoaded: 'Este formulario cambió en otro lugar. Te mostramos la última versión.',
    freshLoadedDapti: 'Dapti cambió este formulario. Te mostramos la última versión.',
    preview: 'Vista previa',
    publish: 'Publicar',
    publishing: 'Publicando…',
    published: 'Publicado',
    questions: 'Preguntas',
    addQuestion: 'Añadir pregunta',
    questionOfTotal: 'Pregunta {n} de {total}',
    editingLive: 'edición en vivo',
    desktop: 'Escritorio',
    mobile: 'Móvil',
    settings: 'Ajustes',
    copyLink: 'Copiar enlace',
    embed: 'Insertar',
    embedTitle: 'Inserta este formulario en tu sitio',
    embedIntro:
      'Pega este fragmento en tu página. El formulario carga dentro y crece según su contenido. El script mantiene la altura sincronizada, así nunca hay scroll interno, y le dice al formulario en qué página está: la dirección, sus parámetros UTM y, si la página carga tu código de seguimiento de HubSpot, la visita de HubSpot.',
    embedCopy: 'Copiar fragmento',
    embedCopied: 'Copiado',
    copied: 'Copiado',
    openForm: 'Abrir formulario',
    qr: 'Código QR',
    qrTitle: 'Código QR de este formulario',
    notLive: 'Aún no está publicado: hasta que lo publiques, este enlace solo dice que el formulario no está publicado y nadie puede responderlo.',
    qrIntro:
      'Imprímelo en un volante o ponlo en una diapositiva. Al escanearlo abre el mismo enlace que Copiar enlace, y sigue funcionando si luego editas el enlace.',
    qrAlt: 'Código QR que abre este formulario',
    qrDownloadPng: 'Descargar PNG',
    qrDownloadSvg: 'Descargar SVG',
    qrPngFailed: 'No se pudo crear el PNG. Prueba con el SVG.',
    renameLink: 'Editar enlace',
    renameTitle: 'Edita el enlace de este formulario',
    renameIntro:
      'Los enlaces que ya compartiste siguen funcionando: redirigen aquí. Los códigos QR impresos, los correos de campaña y los formularios insertados en otros sitios no se rompen.',
    renameLabel: 'Enlace',
    renameSave: 'Guardar enlace',
    renameSaving: 'Guardando',
    renameCancel: 'Cancelar',
    renameTaken: 'Otro formulario de este espacio ya usa ese enlace.',
    renameInvalid: 'Usa minúsculas, números y guiones, hasta 80 caracteres.',
    renameTooLong: 'Ese enlace es demasiado largo. Deja menos de 80 caracteres.',
    renameFailed: 'No se pudo guardar el enlace. Inténtalo de nuevo.',
    toolbar: 'Herramientas',
  },
  logicDialog: {
    open: 'Editar lógica',
    title: 'Lógica: {question}',
    subtitle: 'Define cuándo aparece esta pregunta y a dónde lleva después.',
    visibility: 'Cuándo aparece esta pregunta',
    visibilityHint: 'Si dejas las dos vacías, aparece siempre.',
    routing: 'A dónde lleva la respuesta',
    routingHint: 'Gana la primera regla que coincida; el resto sigue en orden.',
    booking: 'Después de agendar',
    bookingHint: 'A dónde llega quien reserva un espacio.',
    scoreContext: 'Puntaje máximo posible antes de esta pregunta: {n}',
    scoreContextNone: 'Ninguna pregunta anterior suma puntos, así que una regla por puntaje siempre leería 0.',
    noRouting: 'Este tipo de pregunta no tiene valores de respuesta para ramificar. Usa las reglas de visibilidad de arriba.',
    empty: 'Sin lógica. Esta pregunta siempre aparece y continúa en orden.',
    done: 'Listo',
  },
  logic: {
    jumpAfterScreen: 'Este salto ocurre cuando la persona sale de esta pantalla.',
    midScreenTarget: 'Este salto cae a mitad de una pantalla, así que abre la pantalla completa.',
    ownScreenTarget:
      'Este salto apunta dentro de su propia pantalla, así que se ignora y el formulario sigue en orden.',
  },
  branching: {
    open: 'Ramificación',
    title: 'Ramificación',
    subtitle: 'Todas las preguntas en orden. Cambia a dónde lleva cada una, aquí mismo.',
    summary: '{n} de {total} preguntas tienen lógica.',
    summaryNone: 'Ninguna pregunta tiene lógica todavía. Todos recorren el mismo camino.',
    edit: 'Editar',
    editAria: 'Editar la lógica de {question}',
    empty: 'Añade una pregunta primero: todavía no hay nada que enrutar.',
    anyAnswer: 'cualquier respuesta',
    anyBooking: 'cualquier reserva',
    alwaysGoTo: 'Siempre va a',
    nextInOrder: 'Siguiente pregunta en orden',
    endOfForm: 'Fin del formulario',
  },
  scoring: {
    open: 'Puntaje',
    title: 'Puntaje',
    subtitle: 'Todos los puntos del formulario, editables aquí. Un número negativo resta.',
    stepMax: 'Máx {n}',
    noOptions: 'Sin opciones todavía: añade algunas para asignar puntos.',
    inert:
      'El puntaje está apagado, así que estos puntos no se otorgan. Se conservan tal cual: actívalo para volver a usarlos.',
  },
  outcomes: {
    open: 'Resultados',
    title: 'Resultados',
    subtitle: 'Rangos de puntaje asignados a lo que ve quien responde al final. Gana el primer rango que coincida.',
  },
  badges: {
    hidden: 'Oculta',
    contact: 'Contacto',
    logic: 'Lógica',
    rules: '{n} reglas',
    ruleOne: '1 regla',
  },
  partial: {
    label: 'Punto de envío parcial',
    add: 'Punto de envío parcial',
    remove: 'Quitar el punto de envío parcial',
    move: 'Mover el punto de envío parcial',
    info: 'Acerca del punto de envío parcial',
    tipCapture:
      'Captura las respuestas cuando la persona llega a este punto, aunque nunca termine el formulario.',
    tipStored:
      'Cada parcial se guarda como un envío y se actualiza en su lugar si la persona completa el formulario.',
    suggestEmail:
      'Este formulario pide un email, pero las respuestas solo se guardan al final. Captura el lead en cuanto comparta su email: aunque nunca termine.',
    suggestEmailAction: 'Capturar tras la pregunta de email',
    tipNotify: 'Considera avisar a tus respondientes de que sus respuestas pueden recopilarse antes de enviar.',
    tipWhere: 'Míralos en Envíos con el filtro «Parciales».',
    tipCaptcha: 'Con la protección activa, las parciales se guardan pero no se envían a integraciones.',
    tipAfterLast: 'Después de la última pregunta nunca se activa. El envío final ya lo captura todo.',
    designNote:
      'Se configura en la lista de preguntas, en la pestaña Construir: busca la tarjeta «Punto de envío parcial».',
  },
  screens: {
    join: 'Mostrar en la misma pantalla que la pregunta anterior',
    split: 'Empezar una pantalla nueva aquí',
    chip: 'Pantalla {n} · {count} preguntas',
    soloType:
      'Los agendadores, las pantallas de revelación y las subidas de archivo siempre van en su propia pantalla.',
    hidden: 'Las preguntas ocultas nunca se muestran, así que no se unen a una pantalla.',
    max: 'Una pantalla admite hasta {max} preguntas.',
    first: 'No hay ninguna pregunta visible antes de esta, así que no hay una pantalla a la que unirse.',
    hiddenLeaves: 'Al ocultarla, también sale de su pantalla.',
    liveNote:
      'Esta pregunta depende de una respuesta de la misma pantalla, así que aparece y desaparece mientras responden.',
  },
  behavior: {
    revealAfterScreen: 'Mostrar una pantalla de revelación después de esta pantalla',
    revealAfterScreenHint:
      'Añade una tarjeta de revelación justo después de la última pregunta de esta pantalla. Al apagarlo se elimina esa tarjeta. Edita su texto seleccionando la tarjeta.',
  },
  canvas: {
    questionN: 'Pregunta {n}',
    titlePlaceholder: 'Escribe tu pregunta…',
    checkboxPlaceholder: 'Acepto la política de tratamiento de datos',
    checkboxTextEmpty: 'Escribe aquí el texto que va junto a la casilla. Mientras esté vacío, el formulario muestra la descripción como ese texto.',
    checkboxDefault: 'Acepto',
    descriptionPlaceholder: 'Añade una descripción (opcional)',
    optionPlaceholder: 'Opción',
    addOption: 'Añadir opción',
    next: 'Siguiente',
    submit: 'Enviar',
    pts: '{n} pts',
    filePlaceholder: 'Elige un archivo',
    messagePlaceholder: 'Escribe tu mensaje…',
    revealHeadlinePlaceholder: 'Revisando tus respuestas…',
    revealSubtitlePlaceholder: 'Añade una línea que tranquilice (opcional)',
    revealPlays: 'Se muestra {ms} ms y luego el formulario continúa solo.',
    revealVerticalNote: 'Se muestra una vez, después de Enviar y antes del resultado.',
    schedulerDcalSetupTitle: 'Agenda la reunión sin salir del formulario',
    schedulerDcalSetupBody:
      'dCal es el agendador de Dapta. Elige uno de tus tipos de evento y su página de agendamiento corre aquí mismo, dentro de esta pregunta.',
    schedulerDcalSetupPointOne: 'No hay nada que conectar: tu propia cuenta ya lista tus tipos de evento.',
    schedulerDcalSetupPointTwo: 'El nombre y el correo viajan solos, así nadie los escribe dos veces.',
    schedulerDcalSetupPick: 'Elegir un tipo de evento',
    schedulerDcalSetupCreate: 'Crear uno en dCal',
    schedulerUnset: 'Aún no eliges un tipo de evento',
    schedulerNote: 'Aquí eligen un horario. Agendar responde esta pregunta y avanza el formulario.',
    schedulerLoading: 'Cargando el calendario…',
    schedulerLoadError: 'No se pudo cargar el calendario. Revisa que el tipo de evento siga disponible.',
    nameFirstPlaceholder: 'Nombre',
    nameLastPlaceholder: 'Apellidos',
    nameLabelsTitleHidden: 'Oculto en el formulario: cada campo muestra su etiqueta.',
  },
  settings: {
    title: 'Ajustes de la pregunta',
    questionType: 'Tipo de pregunta',
    required: 'Obligatoria',
    checkboxLinks: 'Links en el texto',
    checkboxLinksHint: 'Escribe [texto](https://...) en el texto de la casilla, o agrégalo aquí.',
    checkboxLinkText: 'Texto del link',
    checkboxLinkUrl: 'URL',
    checkboxLinkAdd: 'Agregar link',
    checkboxLinkRemove: 'Quitar link',
    options: 'Opciones',
    addOption: 'Añadir opción',
    optionLayout: 'Mostrar opciones como',
    optionLayoutHint:
      'Cada opción puede llevar un emoji o iniciales en ambos diseños. Las tarjetas los ordenan en una cuadrícula centrada y son el único diseño que puede mostrar un logo.',
    optionLayoutList: 'Lista',
    optionLayoutCards: 'Tarjetas',
    logic: 'Lógica',
    addRule: 'Añadir regla',
    revealSection: 'Pantalla de revelación',
    revealHeadline: 'Titular',
    revealSubtitle: 'Subtítulo',
    revealDuration: 'Duración (ms)',
    revealDurationHint: 'Cuánto se muestra, 500–30000 ms. Por defecto: 2200.',
    revealHint:
      'Se muestra aquí y el formulario continúa solo. Arrastra la tarjeta en la lista para moverla. Ambas líneas aceptan tokens [campo].',
    revealPrewarm: 'Precargar el calendario',
    revealPrewarmHint: 'Carga el calendario de agendamiento del resultado mientras se muestra esta pantalla.',
    revealLook: 'Aspecto',
    revealLoader: 'Cargador',
    revealLoaderHint: 'Qué se anima mientras se muestra la pantalla.',
    revealLoaderSpinner: 'Ruedita',
    revealLoaderBar: 'Solo la barra',
    revealLoaderVersus: 'Tú vs. el match',
    revealLoaderNone: 'Sin animación',
    revealLoaderSize: 'Tamaño del cargador',
    revealTextSize: 'Tamaño del texto',
    revealSizeSm: 'Pequeño',
    revealSizeMd: 'Mediano',
    revealSizeLg: 'Grande',
    revealSizeXl: 'Enorme',
    revealAccentBackground: 'Fondo con el color de acento',
    revealAccentBackgroundHint:
      'Pinta toda la pantalla con el color de acento del formulario, para que la espera se sienta como un momento aparte.',
    revealVersusYou: 'Etiqueta de tu lado',
    revealVersusMatch: 'Etiqueta del match',
    revealVersusStatus: 'Línea de estado',
    revealVersusStatusHint: 'Se muestra bajo el match mientras corre. Vacíala para quitar la línea.',
    revealVersusStatusReset: 'Usar el texto por defecto',
    revealVersusHint: 'Ambas aceptan tokens [campo]. Vacías usan el texto por defecto.',
    schedulerSection: 'Agendador',
    schedulerHint: 'Elige un tipo de evento de Calendly. Cuando alguien agenda, cuenta como su respuesta.',
    schedulerEventType: 'Tipo de evento',
    schedulerPickPlaceholder: 'Selecciona un tipo de evento…',
    schedulerLoading: 'Cargando tipos de evento…',
    schedulerConnect: 'Conecta Calendly en Integraciones para elegir un tipo de evento.',
    schedulerConnectCta: 'Ir a Integraciones',
    schedulerListError: 'No se pudieron cargar tus tipos de evento.',
    schedulerRetry: 'Reintentar',
    schedulerScopedTo:
      'Se muestran los tipos de evento que {email} tiene o de los que es host. Un evento de equipo solo aparece si esa cuenta es uno de sus hosts.',
    schedulerOtherEvent: 'Otro evento: pegar su link',
    schedulerLinkLabel: 'Link del evento de Calendly',
    schedulerLinkPlaceholder: 'https://calendly.com/equipo/evento, o el código del embed',
    schedulerLinkHint:
      'Pega el link de la página del evento, o el código completo del embed de Calendly. Sirve para eventos que la cuenta conectada no ve, y sin conexión.',
    schedulerLinkInvalid:
      'Eso no es un link de evento de Calendly. Debe verse como https://calendly.com/equipo/evento.',
    schedulerLinkInstead: 'O pega el link del evento',
    schedulerMapLinkHint:
      'Nombre y correo se autocompletan. Para mapear las preguntas propias de este evento, elígelo de la lista.',
    schedulerShowDetails: 'Mostrar detalles del evento',
    schedulerMapTitle: 'Autocompletar el formulario de agendamiento',
    schedulerMapHint: 'Envía respuestas de preguntas anteriores a los campos que pide este evento.',
    schedulerMapPickFirst:
      'Elige un tipo de evento para ver los campos que pide su formulario de agendamiento.',
    schedulerMapName: 'Nombre',
    schedulerMapEmail: 'Correo electrónico',
    schedulerMapNotes: 'Notas',
    schedulerMapNotesAuto: 'Automático lo llena solo cuando una de tus preguntas tiene la clave notes.',
    schedulerMapAuto: 'Automático',
    schedulerAfter: 'Al agendar',
    schedulerAfterHint: 'Qué pasa cuando la persona elige un horario.',
    schedulerAfterContinue: 'Continuar a la siguiente pregunta',
    schedulerDcalHint: 'Elige un tipo de evento de dCal. Cuando alguien agenda, cuenta como su respuesta.',
    schedulerDcalScopedTo: 'Mostrando los eventos de {email} y los de sus equipos.',
    schedulerProvider: 'Agendador',
    schedulerProviderCalendly: 'Calendly',
    schedulerProviderDcal: 'dCal',
    schedulerDcalWorkspace: 'Espacio de trabajo',
    schedulerDcalEmpty: 'Este espacio de trabajo todavía no tiene ningún evento.',
    schedulerDcalEmptySwitch: 'Elige otro espacio de trabajo arriba, o bien:',
    schedulerDcalCreate: 'Crear uno en dCal',
    schedulerDcalRefresh: 'Ya lo creé, cargar la lista',
    schedulerDcalRefreshing: 'Cargando la lista de nuevo…',
    schedulerDcalUnavailable: 'dCal no está disponible en esta instalación.',
    schedulerDcalSignIn: 'dCal necesita tu sesión de Dapta. Inicia sesión de nuevo y vuelve a esta pregunta.',
    schedulerDcalNoPage: 'Todavía no tienes una página de agendamiento en dCal. Configúrala en dCal y luego actualiza esta lista.',
    schedulerDcalNoPageLink: 'Configurar tu página de agendamiento',
    schedulerDcalError: 'dCal no pudo responder ahora. Inténtalo de nuevo en un momento.',
    schedulerDcalTeam: 'Equipo: {team}',
    schedulerAfterSubmit: 'Enviar el formulario y mostrar el final',
    scoring: 'Puntaje',
    scoringHint:
      'Cuenta esta pregunta para el puntaje. Los puntos de la opción elegida suman al total; define los rangos en Resultados.',
    scoringFormOff: 'El puntaje está apagado para todo el formulario: enciéndelo en Resultados para puntuar preguntas individuales.',
    scoringZeroHint: 'Asigna puntos a tus respuestas para habilitar los rangos.',
    contactHint: 'Campo de contacto. No afecta el puntaje.',
    advancedTitle: 'Ajustes avanzados',
    badgeDynamic: 'Dinámica',
    badgeEndsForm: 'Termina el formulario',
    badgeHidden: 'Oculta',
    badgeRenamedKey: 'Clave propia',
    badgeScored: 'Con puntos',
    badgeDefault: 'Con valor por defecto',
    prefillTitle: 'Prellenar desde la URL',
    prefillHint: 'Agrega este parámetro al link y la respuesta llega llena.',
    prefillReadOnly: 'solo lectura',
    prefillCopy: 'Copiar',
    prefillCopied: 'Copiado',
    prefillUtmWarning:
      'Una clave que empieza con utm_ nunca se lee de la URL: esas se capturan aparte como datos de campaña. Renombra la clave para que el prellenado funcione.',
    placeholder: 'Placeholder',
    placeholderHint: 'Texto guía que se muestra dentro del campo mientras está vacío.',
    placeholderEmpty: 'Vacío para ninguno',
    width: 'Ancho',
    widthHint: 'En escritorio, dos preguntas seguidas a media columna comparten fila. En celular se apilan.',
    widthFull: 'Completo',
    widthHalf: 'Media',
    defaultAnswer: 'Respuesta por defecto',
    defaultAnswerHint: 'Se usa cuando el link no trae valor. Lo que venga en la URL gana sobre esto.',
    defaultAnswerPlaceholder: 'Vacío para ninguna',
    delete: 'Eliminar pregunta',
    deleteConfirm: '¿Eliminar esta pregunta?',
    empty: 'Selecciona una pregunta para editarla.',
  },
  richText: {
    toolbarLabel: 'Formato de la descripción',
    bold: 'Negrita',
    italic: 'Cursiva',
    strike: 'Tachado',
    heading: 'Título',
    bulletList: 'Lista con viñetas',
    orderedList: 'Lista numerada',
    quote: 'Cita',
    link: 'Enlace',
    image: 'Imagen',
    recall: 'Recordar una respuesta',
    linkPlaceholder: 'https://ejemplo.com',
    imageUrlPlaceholder: 'https://ejemplo.com/captura.png',
    apply: 'Aplicar',
    removeLink: 'Quitar enlace',
    cancel: 'Cancelar',
    uploadImage: 'Subir una imagen',
    orPasteUrl: 'o pega la URL de una imagen',
    uploading: 'Subiendo imagen...',
    uploadFailed: 'No se pudo subir la imagen. Inténtalo de nuevo.',
    uploadTooLarge: 'La imagen es demasiado grande.',
    uploadWrongType: 'Usa una imagen PNG, JPG, WebP o GIF.',
    urlInvalid: 'Escribe una dirección completa con https://.',
    pasteHint: 'Pega o arrastra una captura de pantalla para añadirla.',
    uploadUnavailable: 'Aquí no se pueden subir imágenes. Añade la imagen con su URL.',
    imageAlt: 'Descripción de la imagen',
    imageAltPlaceholder: 'Qué muestra la imagen, para lectores de pantalla',
  },
  tokens: {
    hint: 'Escribe @ o [campo] para insertar una respuesta anterior',
    pickerLabel: 'Insertar una respuesta anterior',
    pickerEmpty: 'Aún no hay respuestas anteriores. Esta es la primera pregunta.',
    pickerNoMatch: 'Ningún campo coincide.',
    warnLater: '«{token}» se pregunta después de este paso: quedará vacío.',
    warnUnknown: '«{token}» no existe en este formulario.',
    warnRaw: '«{token}» queda como texto literal: solo {fixed} rellena una respuesta. Elige el campo de la lista para insertarlo.',
  },
  hubspot: {
    title: 'HubSpot',
    mapTo: 'Asignar a',
    mapToHint: 'Esta respuesta actualiza la propiedad seleccionada del contacto en HubSpot.',
    none: 'Ninguna',
    saving: 'Guardando…',
    saved: 'Guardado',
    saveError: 'No se pudo guardar la asignación. Se revirtió el cambio.',
    loadError: 'No se pudo cargar la asignación de HubSpot.',
    retry: 'Reintentar',
    notEnabled: 'HubSpot no está habilitado en este formulario.',
    configureInConnect: 'Configurar en Conectar',
    notConnected: 'Conecta HubSpot para asignar respuestas a propiedades del contacto.',
    goToIntegrations: 'Ir a Integraciones',
    connectInConnect: 'Conéctalo en la pestaña Conectar',
    needsEmail:
      'Este formulario no pide correo ni agenda nada, así que HubSpot no tiene cómo identificar al contacto. Nada de lo que mapees acá se va a sincronizar. Agrega una pregunta de correo, o un paso de agenda.',
    schedulerDisconnected:
      'El paso de agenda aportaría el correo, pero Calendly no está conectado en esta cuenta: así que no se puede leer al invitado y nada de lo mapeado acá va a llegar a HubSpot.',
    bookingIntro: 'Una reserva produce estos datos. Manda cada uno a una propiedad del contacto.',
    bookingStartHint:
      'Se envía como texto, tal cual lo reportó la reserva. Para una propiedad de fecha real de HubSpot, usa la sincronización de reservas en Conectar.',
    bookingEmailNote:
      'El correo del invitado es la llave del contacto: lo aporta la reserva, por eso no se mapea acá.',
  },
  rules: {
    ifAnswerIs: 'Si la respuesta es',
    then: 'entonces',
    chooseValue: 'elige un valor',
    jumpTo: 'saltar a',
    skipToEnd: 'ir al final',
    showQuestion: 'mostrar',
    hideQuestion: 'ocultar',
    chooseQuestion: 'elige una pregunta',
    add: 'Añadir regla',
    remove: 'Quitar regla',
    firstMatchWins: 'Las reglas se evalúan de arriba hacia abajo; gana la primera coincidencia. Quien no coincida continúa en orden.',
    jumpToTarget: 'saltar a {target}',
  },
  gallery: {
    title: 'Añadir una pregunta',
    search: 'Buscar tipos de pregunta',
    groupContact: 'Contacto',
    groupChoice: 'Elección',
    groupText: 'Texto',
    groupContent: 'Contenido',
    hint: 'Al elegir un tipo se añade la pregunta y se enfoca el lienzo para editarla.',
    close: 'Cerrar',
    noResults: 'No hay tipos que coincidan.',
    revealVerticalTaken: 'Ya añadida. Un formulario de una página muestra su revelación una vez, después de Enviar.',
    fileStorageOff: 'Este despliegue no tiene configurada la subida de archivos.',
    items: {
      name: { title: 'Nombre', desc: 'Campo de nombre completo' },
      email: { title: 'Correo', desc: 'Correo validado' },
      phone: { title: 'Teléfono', desc: 'Número con país' },
      checkbox: { title: 'Casilla de verificación', desc: 'Una casilla para marcar, con links' },
      single: { title: 'Opción única', desc: 'Elegir una' },
      multiple: { title: 'Opción múltiple', desc: 'Elegir varias' },
      dropdown: { title: 'Desplegable', desc: 'Lista compacta' },
      short: { title: 'Texto corto', desc: 'Una línea' },
      long: { title: 'Texto largo', desc: 'Párrafo' },
      url: { title: 'Sitio web', desc: 'URL validada' },
      slider: { title: 'Deslizador', desc: 'Escala de valoración' },
      file: { title: 'Subir archivo', desc: 'Un documento o imagen' },
      message: { title: 'Mensaje', desc: 'Texto, sin campo' },
      reveal: {
        title: 'Pantalla de revelación',
        desc: 'Una breve pausa de procesamiento',
      },
      scheduler: {
        title: 'Agendador',
        desc: 'Agenda una reunión en tu calendario',
      },
    },
  },
  map: {
    title: 'Mapa de lógica · cómo las respuestas recorren el formulario',
    start: 'Inicio',
    branchLegend: 'Rama',
    endLegend: 'Fin / resultado',
    branches: '{n} ramas',
    otherwise: 'En caso contrario',
    end: 'fin',
    result: 'Resultado',
    thankYou: 'Gracias',
    redirect: 'Redirigir → {url}',
    skipEdge: 'Si {value} → ir al final',
    jumpEdge: 'Si {value} → {target}',
    empty: 'Añade preguntas para ver cómo las respuestas recorren tu formulario.',
    startHint: 'Aquí empiezan las personas',
    otherwiseHint: 'si ninguna regla coincide, continúa en orden',
    conditional: 'Condicional',
    condShowIf: 'Mostrar si',
    condHideIf: 'Ocultar si',
    condIn: 'es alguno de',
    condEq: 'es igual a',
    condGt: 'es mayor que',
    condLt: 'es menor que',
    condBetween: 'está entre',
    condAnd: 'y',
    condBlank: '(sin definir)',
    condScore: 'Puntaje hasta aquí',
    condMissingField: 'pregunta eliminada',
    neverAppears: 'Con estas reglas, esta pregunta nunca aparece.',
    outcomeKicker: 'Final',
    zoomIn: 'Acercar',
    zoomOut: 'Alejar',
    zoomFit: 'Ajustar a la pantalla',
    autoArrange: 'Ordenar automáticamente',
    dragHint: 'Arrastra una tarjeta para moverla · arrastra el lienzo para desplazarlo',
  },
  results: {
    pointsTitle: 'Puntos',
    pointsHint: 'Cada respuesta suma al puntaje. Máximo posible: {n}.',
    pointsHintOff: 'El puntaje está apagado. Ninguna respuesta suma por ahora.',
    endTitle: 'Qué pasa al final',
    endHint: 'Asigna rangos de puntaje a un resultado. Gana el primer rango que coincida.',
    addRange: 'Añadir un rango',
    rangeLabel: 'Etiqueta',
    rangeLabelPlaceholder: 'p. ej. Eres un buen fit',
    rangeFrom: 'Desde',
    rangeTo: 'Hasta',
    rangeOpenEnded: 'y más',
    rangeOpenEndedHelp: 'El rango más alto no tiene tope, así que ningún puntaje se queda sin resultado.',
    rangeOverlap: '«{label}» ya cubre {range}. Dos rangos no pueden reclamar el mismo puntaje.',
    rangeInverted: 'Un rango no puede terminar antes de donde empieza.',
    rangeGapNote: 'Ningún rango cubre {ranges}. Esos puntajes ven el final propio del formulario.',
    thankYouMessage: 'Mensaje de agradecimiento',
    redirect: 'Redirigir',
    redirectPlaceholder: 'https://…',
    messagePlaceholder: '«Gracias: te contactaremos.»',
    remove: 'Quitar rango',
    scoringOff: 'El puntaje está desactivado. Actívalo para puntuar respuestas y enrutar por resultado.',
    enableScoring: 'Activar puntaje',
    andAbove: 'y más',
    noQuestions: 'Añade preguntas con puntaje para configurar los puntos.',
  },
  empty: {
    title: 'Construyamos tu formulario',
    subtitle: 'Comienza con un lienzo en blanco, o elige una plantilla lista para editar en vivo.',
    scratch: 'o empieza desde cero: añade tu primera pregunta',
    scratchTitle: 'Empezar desde cero',
    scratchDesc: 'Comienza con un lienzo en blanco y añade tus propias preguntas.',
    templatesLabel: 'O elige una plantilla',
    templates: {
      lead: {
        name: 'Calificador de leads',
        desc: 'Puntúa prospectos y envía los leads calientes a un enlace de reserva.',
        meta: '6 preguntas · puntaje · lógica',
      },
      contact: {
        name: 'Formulario de contacto',
        desc: 'Nombre, correo y un mensaje: enviado a tu bandeja o CRM.',
        meta: '3 preguntas · sin puntaje',
      },
      feedback: {
        name: 'Encuesta de opinión',
        desc: 'Escala de valoración más comentarios abiertos para medir la satisfacción.',
        meta: '4 preguntas · escala',
      },
      rsvp: {
        name: 'Confirmación de asistencia',
        desc: 'Recopila asistencia, número de personas y notas de dieta para un evento.',
        meta: '4 preguntas · lógica',
      },
    },
  },
};

const CATALOG: Record<'en' | 'es', BuilderMessages> = { en, es };

/** Resolve the builder catalog for a locale (defaults to EN for unknown locales). */
export function getBuilderMessages(locale: string): BuilderMessages {
  return CATALOG[locale === 'es' ? 'es' : 'en'];
}

/** Tiny `{var}` interpolation shared by the builder surfaces. */
export function tb(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_m, k: string) => String(vars[k] ?? ''));
}
