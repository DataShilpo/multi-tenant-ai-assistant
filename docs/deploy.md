# Deploying

One machine, Docker Compose, Nginx in front. Everything except Nginx is private to the Docker network.

```
cp .env.production.example .env.production      # PowerShell: Copy-Item
# fill the secrets (each: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
```
Open `http://localhost:8080`. Create the demo data with `seed-demo` pointed at `API_URL=http://localhost:8080/api`.

Models: install [Ollama](https://ollama.com) on the host and run `ollama pull nomic-embed-text` and `ollama pull qwen2.5:7b` (or switch to OpenAI in `.env.production`).

## Before real users

- **TLS**: put the stack behind HTTPS. Easiest: a Cloudflare tunnel or Caddy/Traefik in front of Nginx. If you terminate TLS in Nginx, add the certificate and a `listen 443 ssl` server block, and redirect port 80.
- **Backups**: the `pgdata` volume (database) and the `storage` volume (uploaded PDFs). A backup of one without the other is incomplete.
- **Secrets**: never reuse the development values. The API refuses to start in production with the default `AI_INTERNAL_KEY`.
- **First deploy**: check `docker compose ... ps`, then `curl http://localhost:8080/api/health`.
- **Updating**: `git pull`, then the same `up -d --build`. Migrations run automatically in the `migrate` service before the API starts.
- **Scaling the worker**: `docker compose ... up -d --scale worker=3` is safe; the queue never hands the same document to two workers.
- `TRUST_PROXY=1` is already set so rate limits see the visitor's real IP, and Nginx overwrites `X-Forwarded-For` so it cannot be forged.

## What was and was not tested

See the Verification section of the README. The Docker images and `docker-compose.prod.yml` were written but could not be built in the authoring environment (no Docker); the Nginx config, the production build of each app and the Node start command were run for real.
