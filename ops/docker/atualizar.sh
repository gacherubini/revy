#!/bin/sh
# Handover: a cron made before the English names still calls this address. Removed in a later change.
exec sh "$(dirname "$0")/update.sh" "$@"
