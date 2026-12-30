#!/bin/sh
# Starts a throwaway database, a mail server and two UIs, and goes through every page in Chromium. Removes all of it
# afterwards. Needs docker, go, node, curl, openssl.
#   PLAYWRIGHT=/path/to/playwright-core CHROME=/path/to/chrome [SHOTS=folder] test/run.sh
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'kill ${pids:-} 2>/dev/null || true; docker rm -f shinkai-ui-test shinkai-ui-mail >/dev/null 2>&1 || true; rm -r "$tmp"' EXIT
pids=
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2 -subj /CN=localhost \
  -addext subjectAltName=DNS:localhost -keyout "$tmp/key.pem" -out "$tmp/cert.pem" 2>/dev/null
chmod 755 "$tmp"; chmod 644 "$tmp/key.pem" # the container reads it; it lives for this run only
go build -o "$tmp/ui" .
docker run -d --name shinkai-ui-test -e POSTGRES_PASSWORD=test -p 127.0.0.1:55499:5432 postgres:18-alpine >/dev/null
docker run -d --name shinkai-ui-mail -v "$tmp:/certs:ro" -p 127.0.0.1:55495:1025 -p 127.0.0.1:55496:8025 \
  -e MP_SMTP_TLS_CERT=/certs/cert.pem -e MP_SMTP_TLS_KEY=/certs/key.pem -e MP_SMTP_REQUIRE_STARTTLS=true \
  -e MP_SMTP_AUTH_ACCEPT_ANY=true axllent/mailpit:v1.35.1 >/dev/null
until docker exec shinkai-ui-test pg_isready -qh 127.0.0.1 -U postgres; do sleep 0.3; done
SHINKAI_MASTER_KEY=$(openssl rand -base64 32)
export SHINKAI_MASTER_KEY OPERATORS=budi@example.com SSL_CERT_FILE="$tmp/cert.pem" SMTP_USER=x SMTP_PASSWORD=local-only

start() { # name port config
  docker exec shinkai-ui-test psql -qU postgres -c "create database $1"
  export DB_DSN="postgres://postgres:test@127.0.0.1:55499/$1?sslmode=disable" ADDR="127.0.0.1:$2" SHINKAI_CONFIG="$3"
  "$tmp/ui" migrate 2>"$tmp/setup" || { cat "$tmp/setup"; exit 1; }
  echo 'kopi hitam tanpa gula' | "$tmp/ui" add budi@example.com >/dev/null 2>"$tmp/setup" || { cat "$tmp/setup"; exit 1; }
  "$tmp/ui" serve >"$tmp/$1.log" 2>&1 & pids="$pids $!"
  until curl -fs -o /dev/null "http://localhost:$2/"; do sleep 0.2; done
}
start pages 8099 config/default.json
start steps 8098 test/steps.json

URL=http://localhost:8099 node test/browser.mjs & one=$!
URL=http://localhost:8098 MAIL=http://127.0.0.1:55496 node test/steps.mjs & two=$!
bad=0
wait $one || { bad=1; tail -20 "$tmp/pages.log"; }
wait $two || { bad=1; tail -20 "$tmp/steps.log"; }
exit $bad
