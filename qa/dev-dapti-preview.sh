#!/usr/bin/env bash
# Boots dForms with the Dapti chat on, against a local stand-in for Dapti, for
# qa/e2e/v23-dapti-preview.spec.ts (config qa/playwright.dapti-preview.config.ts).
#   web http://localhost:3420, api http://localhost:4420, mock Dapti :4498
#   db .data/qa-dapti-preview.db
# The three ports move with QA_DAPTI_PREVIEW_WEB_PORT, QA_DAPTI_PREVIEW_API_PORT
# and QA_DAPTI_PREVIEW_MOCK_PORT, so two checkouts can run it side by side (the
# Playwright config and the spec read the same variables).
# The web app runs from a production build (`next build` + `next start`): a
# dev server in a worktree can run out of file watchers.
set -euo pipefail
cd "$(dirname "$0")/.."

WEB_PORT="${QA_DAPTI_PREVIEW_WEB_PORT:-3420}"
API_PORT_E2E="${QA_DAPTI_PREVIEW_API_PORT:-4420}"
MOCK_PORT="${QA_DAPTI_PREVIEW_MOCK_PORT:-4498}"

export DATABASE_URL="file:./.data/qa-dapti-preview.db"
export API_PORT="$API_PORT_E2E"
export NEXT_PUBLIC_API_URL="http://localhost:$API_PORT_E2E"
export PUBLIC_APP_URL="http://localhost:$WEB_PORT"
export EMAIL_PROVIDER="log-only"
export AUTH_PROVIDER="local"
export NEXT_DIST_DIR=".next-dapti-preview"
# The phone layout is checked with what sits above the chat in a real
# workspace: the referral strip and the integrations announcement (a Dapta
# announcement: the API reads the product name). REFERRAL_PROGRAM=false and
# QA_DAPTI_PREVIEW_ANNOUNCEMENT=false turn them off.
export REFERRAL_PROGRAM="${REFERRAL_PROGRAM:-true}"
ANNOUNCEMENT_NAME="dForms"
[[ "${QA_DAPTI_PREVIEW_ANNOUNCEMENT:-true}" == "true" ]] || ANNOUNCEMENT_NAME="Forms"
export DAPTI_CHAT_ENABLED="true"
export DAPTI_API_URL="http://localhost:$MOCK_PORT"
# A value the spec looks for in everything the browser sees: it must never be there.
export DFORMS_SURFACE_KEY="e2e-surface-key-never-in-the-browser"

pnpm run build:packages
rm -f .data/qa-dapti-preview.db
pnpm run db:migrate
pnpm run db:seed
# The local provider signs in as the first account; give it an identity-service
# workspace id, as a real workspace has, so the chat has somewhere to talk to.
node --input-type=module -e "
import { createRequire } from 'node:module';
const Database = createRequire(process.cwd() + '/packages/db/package.json')('better-sqlite3');
const db = new Database('.data/qa-dapti-preview.db');
const row = db.prepare('SELECT id FROM account ORDER BY created_at ASC LIMIT 1').get();
db.prepare('UPDATE account SET external_id = ? WHERE id = ?').run('3b2c0000-0000-4000-8000-0000000e2e01', row.id);
// A zone already set: the first admin's browser does not seed one, so no toast covers the composer.
db.prepare('UPDATE account SET timezone = ? WHERE timezone IS NULL').run('UTC');
db.close();
"

(cd apps/web && pnpm exec next build)

cleanup() {
  [[ -n "${MOCK_PID:-}" ]] && kill "$MOCK_PID" 2>/dev/null || true
  [[ -n "${API_PID:-}" ]] && kill "$API_PID" 2>/dev/null || true
  [[ -n "${WEB_PID:-}" ]] && kill "$WEB_PID" 2>/dev/null || true
}
trap cleanup EXIT

node qa/dapti-preview-mock.mjs "$MOCK_PORT" &
MOCK_PID=$!
NEXT_PUBLIC_PRODUCT_NAME="$ANNOUNCEMENT_NAME" pnpm --filter @quill/api dev &
API_PID=$!
(cd apps/web && pnpm exec next start -p "$WEB_PORT") &
WEB_PID=$!

wait
