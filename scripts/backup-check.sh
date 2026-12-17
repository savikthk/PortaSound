#!/usr/bin/env bash
# No network, credentials or host volumes in the restore container.
set -euo pipefail
docker compose run --rm --no-deps -T backup latest |
  docker run --rm -i --network none --user postgres --read-only \
    --cap-drop ALL --security-opt no-new-privileges:true \
    --tmpfs /tmp:rw,noexec,nosuid,nodev,size=1g,mode=1777 \
    --entrypoint sh postgres:18-alpine -ec '
      cd /tmp
      export PGHOST=/tmp PGDATA=/tmp/restore PGDATABASE=postgres
      initdb --no-sync --auth-local=trust --auth-host=reject >/dev/null
      pg_ctl -l /tmp/check.log -o "-c listen_addresses= -k /tmp" -w start >/dev/null
      trap "pg_ctl -m fast -w stop >/dev/null" EXIT
      if ! pg_restore --exit-on-error --no-owner --no-acl -d postgres 2>>/tmp/check.log; then
          echo "Restore failed. Check the archive and available tmpfs space." >&2
          exit 1
      fi
      psql -X -v ON_ERROR_STOP=1 -c "SELECT 1 FROM products, variants, orders, order_items, schema_migrations LIMIT 0" >/dev/null
      echo "Backup restored and schema verified in an isolated PostgreSQL instance."
    '
