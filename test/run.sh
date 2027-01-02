#!/bin/sh
# Starts a throwaway database, a mail server, the console and two showcases, and goes through every page in Chromium. Removes all of it
# afterwards. Needs docker, go, node, curl, openssl.
#   PLAYWRIGHT=/path/to/playwright-core CHROME=/path/to/chrome [SHOTS=folder] test/run.sh
set -eu
cd "$(dirname "$0")/.."
node test/weaker.mjs
tmp=$(mktemp -d)
trap 'kill ${pids:-} 2>/dev/null || true; docker rm -f shinkai-web-test shinkai-web-mail >/dev/null 2>&1 || true; rm -r "$tmp"' EXIT
pids=
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2 -subj /CN=localhost \
  -addext subjectAltName=DNS:localhost -keyout "$tmp/key.pem" -out "$tmp/cert.pem" 2>/dev/null
chmod 755 "$tmp"; chmod 644 "$tmp/key.pem" # the container reads it; it lives for this run only
go build -o "$tmp/ui" .
docker run -d --name shinkai-web-test -e POSTGRES_PASSWORD=test -p 127.0.0.1:55499:5432 postgres:18-alpine >/dev/null
docker run -d --name shinkai-web-mail -v "$tmp:/certs:ro" -p 127.0.0.1:55495:1025 -p 127.0.0.1:55496:8025 \
  -e MP_SMTP_TLS_CERT=/certs/cert.pem -e MP_SMTP_TLS_KEY=/certs/key.pem -e MP_SMTP_REQUIRE_STARTTLS=true \
  -e MP_SMTP_AUTH_ACCEPT_ANY=true axllent/mailpit:v1.35.1 >/dev/null
until docker exec shinkai-web-test pg_isready -qh 127.0.0.1 -U postgres; do sleep 0.3; done
SHINKAI_MASTER_KEY=$(openssl rand -base64 32)
export SHINKAI_MASTER_KEY OPERATORS=budi@example.com SSL_CERT_FILE="$tmp/cert.pem" SMTP_USER=x SMTP_PASSWORD=local-only

start() { # name part port config [name of the part whose config file it shares]
  docker exec shinkai-web-test psql -qU postgres -c "create database $1"
  [ -n "${5:-}" ] || { mkdir "$tmp/$1"; cp "$4" "$tmp/$1/shinkai.json"; } # the console changes it
  export DB_DSN="postgres://postgres:test@127.0.0.1:55499/$1?sslmode=disable" ADDR="127.0.0.1:$3" SHINKAI_CONFIG="$tmp/${5:-$1}/shinkai.json"
  "$tmp/ui" migrate 2>"$tmp/setup" || { cat "$tmp/setup"; exit 1; }
  echo 'kopi hitam tanpa gula' | "$tmp/ui" add budi@example.com >/dev/null 2>"$tmp/setup" || { cat "$tmp/setup"; exit 1; }
  "$tmp/ui" "$2" >"$tmp/$1.log" 2>&1 & pids="$pids $!"
  until curl -fs -o /dev/null "http://localhost:$3/signin"; do sleep 0.2; done
}
start admin admin 8097 config/default.json
start showcase showcase 8099 config/default.json ${TOUR:+admin} # in the tour the showcase follows the console
start steps showcase 8098 test/steps.json

if [ -n "${TOUR:-}" ]; then # the recorded tour instead of the tests: one video per scenario and results.json in the folder $TOUR. Needs ffmpeg
  ADMIN=http://localhost:8097 SHOW=http://localhost:8099 CODES=http://localhost:8098 MAIL=http://127.0.0.1:55496 OUT="$TOUR" node test/tour.mjs
  exit $?
fi

URL=http://localhost:8097 node test/admin.mjs & one=$!
URL=http://localhost:8099 node test/showcase.mjs & two=$!
URL=http://localhost:8098 MAIL=http://127.0.0.1:55496 node test/steps.mjs & three=$!
bad=0
wait $one || { bad=1; tail -20 "$tmp/admin.log"; }
wait $two || { bad=1; tail -20 "$tmp/showcase.log"; }
wait $three || { bad=1; tail -20 "$tmp/steps.log"; }
exit $bad
