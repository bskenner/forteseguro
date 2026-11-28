#!/bin/bash
set -e
pnpm install --frozen-lockfile
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f artifacts/fiefdom/game/docker/schema.sql
pnpm --filter db push
