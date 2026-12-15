.PHONY: init up demo studio import test down logs orders lan

init:
	@if [ ! -f .env ]; then \
		set -eu; umask 077; password=$$(openssl rand -hex 24); \
		printf 'DB_PASSWORD=%s\nAPI_PORT=8080\n' "$$password" > .env; \
	fi
	@if ! grep -q '^ADMIN_TOKEN=' .env; then \
		set -eu; token=$$(openssl rand -hex 32); \
		printf 'ADMIN_TOKEN=%s\n' "$$token" >> .env; \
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
