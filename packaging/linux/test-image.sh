#!/usr/bin/env bash
# Starts a built image the way compose.yaml does and checks that it works.
# Usage: test-image.sh <image> <expected version> <expected update repo>
set -euo pipefail

image=$1
version=$2
update_repo=$3
name=seerr-image-test
url=http://localhost:5055/api/v1
config=$(mktemp -d)

cleanup() {
  status=$?
  [ "$status" -eq 0 ] || docker logs "$name" || true
  docker rm -f "$name" >/dev/null 2>&1 || true
  exit "$status"
}
trap cleanup EXIT

check() {
  if [ "$2" != "$3" ]; then
    echo "FAIL: $1 is '$2', expected '$3'"
    exit 1
  fi
  echo "ok: $1 is $2"
}

wait_until_ready() {
  for _ in $(seq 60); do
    curl -fsS "$url/status" >/dev/null 2>&1 && return
    sleep 2
  done
  echo 'FAIL: Seerr did not answer within 2 minutes'
  exit 1
}

check 'architecture' "$(docker image inspect -f '{{.Architecture}}' "$image")" arm64

sudo chown 1000:1000 "$config"
docker run -d --init --name "$name" -p 5055:5055 -v "$config:/app/config" "$image"
wait_until_ready

check 'version' "$(curl -fsS "$url/status" | jq -r .version)" "$version"
check 'update repository' "$(docker exec "$name" printenv SEERR_UPDATE_REPO)" "$update_repo"
check 'data folder mounted' "$(curl -fsS "$url/status/appdata" | jq -r .appData)" true
check 'login page' "$(curl -sSL -o /dev/null -w '%{http_code}' http://localhost:5055/)" 200
sudo test -s "$config/db/db.sqlite3"
sudo test -s "$config/settings.json"
echo 'ok: settings and database are in the data folder'

# The same data has to load again, as it does after a restart or an update.
api_key=$(sudo jq -r .main.apiKey "$config/settings.json")
docker rm -f "$name" >/dev/null
docker run -d --init --name "$name" -p 5055:5055 -v "$config:/app/config" "$image"
wait_until_ready
[ "$api_key" = "$(sudo jq -r .main.apiKey "$config/settings.json")" ] || {
  echo 'FAIL: settings changed when the container was replaced'
  exit 1
}
echo 'ok: data is kept when the container is replaced'
