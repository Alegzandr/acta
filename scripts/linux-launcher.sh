#!/bin/sh
# Started by the AppImage as `Acta`. Chromium's sandbox needs unprivileged user
# namespaces, which some distributions refuse to programs without a profile
# (Ubuntu 23.10 and later): Electron would then not start at all. Acta opens there
# without that sandbox, and with it everywhere else.
here=$(dirname "$(readlink -f "$0")")
if unshare --user --map-root-user true 2>/dev/null; then
    exec "$here/acta-app" "$@"
fi
exec "$here/acta-app" --no-sandbox "$@"
