#!/bin/sh
# Imports the data of a 0.7 install whose key is in the Secret Service, then
# opens it again, in a desktop session of its own.
# Usage: dbus-run-session -- scripts/ci/secret-service.sh <0.7 acta-cli> <new acta-cli>
set -eu
old=$1
new=$2
XDG_DATA_HOME=$(mktemp -d)
export XDG_DATA_HOME
trap 'rm -rf "$XDG_DATA_HOME"' EXIT
printf 'test' | gnome-keyring-daemon --unlock --components=secrets >/dev/null
"$old" snapshot list
[ ! -e "$XDG_DATA_HOME/acta/data/acta.key" ] || { echo "the old key is not in the Secret Service" >&2; exit 1; }
"$new" snapshot list
"$new" snapshot list
[ -s "$XDG_DATA_HOME/acta/store/acta.db" ]
[ ! -e "$XDG_DATA_HOME/acta/store/acta.key" ] || { echo "the new key is not in the Secret Service" >&2; exit 1; }
echo "ok: imported and opened again with keys of the Secret Service"
