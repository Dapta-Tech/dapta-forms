#!/usr/bin/env bash
# Boots dForms with the Dapti chat on, against a local stand-in for Dapti, for
# qa/e2e/v22-dapti-chat.spec.ts (config qa/playwright.dapti.config.ts).
#   web http://localhost:3410 · api http://localhost:4410 · mock Dapti :4499
#   db .data/qa-dapti.db
# The three ports move with QA_DAPTI_WEB_PORT, QA_DAPTI_API_PORT and
# QA_DAPTI_MOCK_PORT, so two checkouts can run it side by side (the Playwright
# config and the specs read the same variables).
# The web app runs from a production build (`next build` + `next start`): a
# dev server in a worktree can run out of file watchers.
set -euo pipefail
cd "$(dirname "$0")/.."

WEB_PORT="${QA_DAPTI_WEB_PORT:-3410}"
API_PORT_E2E="${QA_DAPTI_API_PORT:-4410}"
MOCK_PORT="${QA_DAPTI_MOCK_PORT:-4499}"

export DATABASE_URL="file:./.data/qa-dapti.db"
export API_PORT="$API_PORT_E2E"
export NEXT_PUBLIC_API_URL="http://localhost:$API_PORT_E2E"
export PUBLIC_APP_URL="http://localhost:$WEB_PORT"
export EMAIL_PROVIDER="log-only"
export AUTH_PROVIDER="local"
export NEXT_DIST_DIR=".next-dapti"
export REFERRAL_PROGRAM="false"
export DAPTI_CHAT_ENABLED="true"
export DAPTI_API_URL="http://localhost:$MOCK_PORT"
# A value the spec looks for in everything the browser sees: it must never be there.
export DFORMS_SURFACE_KEY="e2e-surface-key-never-in-the-browser"

pnpm run build:packages
rm -f .data/qa-dapti.db
pnpm run db:migrate
pnpm run db:seed
# The local provider signs in as the first account; give it an identity-service
# workspace id, as a real workspace has, so the chat has somewhere to talk to.
node --input-type=module -e "
import { createRequire } from 'node:module';
const Database = createRequire(process.cwd() + '/packages/db/package.json')('better-sqlite3');
const db = new Database('.data/qa-dapti.db');
const row = db.prepare('SELECT id FROM account ORDER BY created_at ASC LIMIT 1').get();
db.prepare('UPDATE account SET external_id = ? WHERE id = ?').run('3b2c0000-0000-4000-8000-0000000e2e01', row.id);
db.close();
"

(cd apps/web && pnpm exec next build)

cleanup() {
  [[ -n "${MOCK_PID:-}" ]] && kill "$MOCK_PID" 2>/dev/null || true
  [[ -n "${API_PID:-}" ]] && kill "$API_PID" 2>/dev/null || true
  [[ -n "${WEB_PID:-}" ]] && kill "$WEB_PID" 2>/dev/null || true
}
trap cleanup EXIT

node qa/dapti-mock.mjs "$MOCK_PORT" &
MOCK_PID=$!
pnpm --filter @quill/api dev &
API_PID=$!
(cd apps/web && pnpm exec next start -p "$WEB_PORT") &
WEB_PID=$!

wait
