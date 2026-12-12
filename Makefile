.PHONY: up down reset psql check

up:
	docker compose up -d

down:
	docker compose down

# Deletes data volumes. The init script runs again on the next `make up`.
reset:
	docker compose down -v

psql:
	docker compose exec postgres sh -c 'psql -U "$$POSTGRES_USER" -d "$$POSTGRES_DB"'

# Step 0 acceptance check: pgvector enabled and the non-bypass runtime role exists.
check:
	@docker compose exec -T postgres sh -c 'psql -U "$$POSTGRES_USER" -d "$$POSTGRES_DB" -tAc "SELECT extname FROM pg_extension WHERE extname = '"'"'vector'"'"'"' | grep -qx vector && echo "OK: pgvector enabled" || (echo "FAIL: pgvector missing" && exit 1)
	@docker compose exec -T postgres sh -c 'psql -U "$$POSTGRES_USER" -d "$$POSTGRES_DB" -tAc "SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = '"'"'mtai_app'"'"'"' | grep -qx 'f|f' && echo "OK: mtai_app is not superuser and cannot bypass RLS" || (echo "FAIL: mtai_app role wrong or missing" && exit 1)
	@docker compose exec -T redis redis-cli ping | grep -qx PONG && echo "OK: redis responds" || (echo "FAIL: redis" && exit 1)
