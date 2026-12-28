#!/bin/sh
# Downloads the IPinfo Lite database and puts it in the place of the one before. After any
# failure the one before stays, and the exit code is not 0.
#
#   IPINFO_TOKEN  required
#   IPINFO_DIR    where the database goes, /srv/ipinfo by default. ipinfo-lite.service lets the
#                 script write only there, so another directory has to be changed there too
#   IPINFO_URL    for the tests
set -eu
: "${IPINFO_TOKEN:?is not set}"
dir="${IPINFO_DIR:-/srv/ipinfo}"
url="${IPINFO_URL:-https://ipinfo.io/data/ipinfo_lite.mmdb}"
live="$dir/ipinfo_lite.mmdb"
# In the same directory, or the mv below is a copy and not a rename.
new="$live.tmp"
# The database is binary: tr and grep must not read it as UTF-8.
export LC_ALL=C
trap 'rm -f "$new"' EXIT

# The token is a part of the address. curl reads it from stdin, because its arguments are in
# the list of processes, for every user of the host.
# --max-time is for one attempt. With --retry-max-time all of them end within 25 minutes, which
# is before the TimeoutStartSec of ipinfo-lite.service.
printf 'url = "%s?token=%s"\n' "$url" "$IPINFO_TOKEN" |
	curl --config - --fail --silent --show-error --location \
		--retry 5 --retry-connrefused --retry-max-time 900 --max-time 600 --output "$new"

# Every MMDB file ends with its metadata, and this text begins it. An error page, a gzipped
# file and the first part of a database do not have it there. Without the tr, BusyBox grep
# stops at the first zero byte of a line.
tail -c 131072 "$new" | tr -d '\000' | grep -q 'MaxMind\.com' || {
	echo "What was downloaded is not a whole database. The one before stays." >&2
	exit 1
}
# The apps run as other users than this script, whatever its umask is.
chmod 644 "$new"
mv "$new" "$live"
echo "Updated $live"
