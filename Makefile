.PHONY: init up demo studio import test down logs orders lan

init:
	@if [ ! -f .env ]; then \
		set -eu; umask 077; password=$$(openssl rand -hex 24); \
		printf 'DB_PASSWORD=%s\nAPI_PORT=8080\n' "$$password" > .env; \
	fi

up: init
	docker compose up --build -d --wait

lan: up
	@node scripts/lan.mjs

demo:
	docker compose exec -T api /shop import < backend/testdata/demo.json
	$(MAKE) studio

studio:
	docker compose exec -T api /shop import < backend/testdata/studio.json

import:
	docker compose exec -T api /shop import

test:
	@set -e; trap 'docker compose -f compose.test.yaml down' EXIT; \
	docker compose -f compose.test.yaml run --build --rm tests

orders:
	docker compose exec -T api /shop orders

logs:
	docker compose logs -f api

down:
	docker compose down

.PHONY: backup backup-check
backup:
	docker compose run --rm --no-deps -T backup once

backup-check:
	bash scripts/backup-check.sh

.PHONY: admin-setup admin admin-add admin-revoke
# Pass staff data as environment variables, never as shell source.
export LOGIN ROLE PUBKEY
admin-setup:
	@sh scripts/admin.sh setup
admin:
	@sh scripts/admin.sh connect
admin-add:
	@sh scripts/admin.sh add
admin-revoke:
	@sh scripts/admin.sh revoke

.PHONY: test-admin
test-admin:
	bash scripts/test-admin.sh

.PHONY: admin-qr
admin-qr:
	@python3 scripts/admin-qr.py
