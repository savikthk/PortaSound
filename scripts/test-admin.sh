#!/usr/bin/env bash
# Bring up a unique disposable Compose project. Never add test users to the local store.
set -euo pipefail
umask 077
tmp=$(mktemp -d)
project=ps-admin-check-$(openssl rand -hex 8)
export API_PORT=18080 WEB_PORT=13000 ADMIN_SSH_PORT=12222
export DB_PASSWORD=$(openssl rand -hex 24)
compose() { docker compose -p "$project" "$@"; }
cleanup() {
  if [[ -n ${tunnel:-} ]]; then kill "$tunnel" 2>/dev/null || true; fi
  compose down --volumes
  rm -f "$tmp"/{test,test.pub,known_hosts}
  rmdir "$tmp"
}
trap cleanup EXIT
compose up --build --wait -d web
compose exec -T api /shop import < backend/testdata/demo.json
compose exec -T api /shop import < backend/testdata/studio.json
ssh-keygen -q -t ed25519 -N '' -f "$tmp/test"
printf '[127.0.0.1]:12222 %s\n' "$(compose exec -T api /shop host-key)" > "$tmp/known_hosts"
seed=$(compose exec -T api /shop staff-add tester owner < "$tmp/test.pub" | tail -1)
ssh -F /dev/null -NT -o ExitOnForwardFailure=yes -o BatchMode=yes -o IdentitiesOnly=yes \
    -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$tmp/known_hosts" \
    -i "$tmp/test" -p 12222 -L 127.0.0.1:3100:127.0.0.1:3100 tester@127.0.0.1 &
tunnel=$!
for i in {1..30}; do
    kill -0 "$tunnel"
    if curl --silent --fail http://127.0.0.1:3100/api/v1/admin/session >/dev/null; then break; fi
    sleep 0.3
done
kill -0 "$tunnel"
printf '%s' "$seed" | node frontend/admin-check.mjs
compose exec -T api /shop staff-revoke tester
test "$(curl -s -w '%{http_code}' -o /dev/null http://127.0.0.1:3100/api/v1/admin/session)" = 403
echo "SSH account revocation verified."
