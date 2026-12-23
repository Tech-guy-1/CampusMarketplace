#!/usr/bin/env bash
# Rebuild the local test database from the real migrations (needs PostgreSQL 16 on port 5433).
set -e
cd "$(dirname "$0")/.."
B=/usr/lib/postgresql/16/bin
export PGHOST=/tmp PGPORT=5433 PGUSER=pgtest
su pgtest -c "$B/dropdb --if-exists cw; $B/createdb cw; $B/psql -q -v ON_ERROR_STOP=1 -d cw -f $PWD/tests/supabase_shim.sql" >/dev/null
for f in $(ls "$PWD"/supabase/migrations/*.sql | sort); do
  su pgtest -c "$B/psql -q -v ON_ERROR_STOP=1 -d cw -f $f" || { echo "FAILED: $f"; exit 1; }
done
echo "database ready"
