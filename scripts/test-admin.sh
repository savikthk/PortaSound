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
compose exec -T api /shop staff-add owner owner < "$tmp/test.pub" >/dev/null
# Use the actual Compose command from admin-qr, scoped to this disposable project.
seed=$(COMPOSE_PROJECT_NAME="$project" python3 - "$tmp/test.pub" <<'PYTHON'
import base64, hashlib, hmac, runpy, secrets, struct, sys, time
from pathlib import Path
from unittest.mock import patch

secret = secrets.token_bytes(20)
seed = base64.b32encode(secret).decode("ascii")
counter = struct.pack(">Q", int(time.time()) // 30)
digest = hmac.new(secret, counter, hashlib.sha1).digest()
offset = digest[-1] & 15
code = (int.from_bytes(digest[offset:offset+4], "big") & 0x7fffffff) % 1000000
with patch("getpass.getpass", return_value=f"{code:06d}"):
    runpy.run_path("scripts/admin-qr.py")["confirm"](Path(sys.argv[1]).read_text(), seed, "test")
print(seed)
PYTHON
)
ssh -F /dev/null -NT -o ExitOnForwardFailure=yes -o BatchMode=yes -o IdentitiesOnly=yes \
    -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$tmp/known_hosts" \
    -i "$tmp/test" -p 12222 -L 127.0.0.1:3100:127.0.0.1:3100 owner@127.0.0.1 &
tunnel=$!
for i in {1..30}; do
    kill -0 "$tunnel"
    if curl --silent --fail http://127.0.0.1:3100/api/v1/admin/session >/dev/null; then break; fi
    sleep 0.3
done
kill -0 "$tunnel"
printf '%s' "$seed" | node frontend/admin-check.mjs
compose exec -T api /shop staff-revoke owner
test "$(curl -s -w '%{http_code}' -o /dev/null http://127.0.0.1:3100/api/v1/admin/session)" = 403
echo "SSH account revocation verified."
