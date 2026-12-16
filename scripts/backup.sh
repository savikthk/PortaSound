#!/bin/sh
# Runs inside the PostgreSQL client container. Only publish complete archives.
set -eu
umask 077
export LC_ALL=C
mkdir -p /backups/portasound
cd /backups/portasound

snapshot() (
    flock -x 9
    today=$(date -u +%Y%m%d)
    if [ "$1" = daily ]; then
        for archive in "$today"T*-daily.dump; do
            [ ! -f "$archive" ] || exit 0
        done
    fi

    tmp=$(mktemp .pending-XXXXXXXX)
    trap 'rm -f -- "$tmp"' EXIT
    pg_dump --format=custom --lock-wait-timeout=30s --no-acl --file="$tmp"
    pg_restore --no-owner --no-acl --file=/dev/null "$tmp"
    final=$(date -u +%Y%m%dT%H%M%SZ)-${tmp#.pending-}-$1.dump
    mv -- "$tmp" "$final"
    printf 'PortaSound backup ready: %s\n' "$final"

    # Only rotate our own dated archives, never the other schedule.
    set -- ????????T??????Z-????????-"$1".dump
    while [ "$#" -gt 7 ]; do
        rm -- "$1"
        shift
    done
)

case "${1:-}" in
    schedule)
        while :; do
            sh "$0" daily
            sleep 3600
        done
        ;;
    daily|once) snapshot "$1" 9>.lock ;;
    latest)
        exec 9>.lock
        flock -s 9
        for file in ????????T??????Z-????????-*.dump; do
            case "$file" in
                *-once.dump|*-daily.dump)
                    if [ -f "$file" ] && [ ! -L "$file" ] && { [ -z "${latest:-}" ] || [ "$file" -nt "$latest" ]; }; then
                        latest=$file
                    fi ;;
            esac
        done
        if [ -z "${latest:-}" ]; then
            echo "No backup available. Run make backup first." >&2
            exit 1
        fi
        printf 'Checking %s\n' "$latest" >&2
        cat -- "$latest"
        ;;
    *) exit 2 ;;
esac
