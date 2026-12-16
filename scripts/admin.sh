#!/bin/sh
set -eu
umask 077
login=${LOGIN:-owner}
key=secrets/portasound_ed25519
case "$1" in
    setup)
        if [ ! -t 0 ] || [ ! -t 1 ]; then
            echo "Запустите make admin-setup в своём терминале." >&2
            exit 1
        fi
        docker compose exec -T api /shop health
        mkdir -p secrets
        if [ ! -f "$key" ]; then
            echo "Задайте пароль для личного SSH-ключа. Не отправляйте его другим людям."
            ssh-keygen -t ed25519 -a 64 -f "$key" -C "PortaSound owner"
        fi
        echo "Добавьте секрет из следующей строки в приложение-аутентификатор. Он показывается один раз."
        docker compose exec -T api /shop staff-add owner owner < "$key.pub"
        echo "Затем выполните make admin. Не публикуйте содержимое терминала."
        ;;
    connect)
        test -f "$key" || { echo "Сначала выполните make admin-setup" >&2; exit 1; }
        port=$(docker compose port api 2222)
        port=${port##*:}
        host=$(docker compose exec -T api /shop host-key)
        printf '[127.0.0.1]:%s %s\n' "$port" "$host" > secrets/known_hosts
        echo "После подключения откройте http://127.0.0.1:3100/admin. Для остановки нажмите Ctrl+C."
        exec ssh -F /dev/null -NT -o ExitOnForwardFailure=yes -o IdentitiesOnly=yes \
            -o StrictHostKeyChecking=yes -o UserKnownHostsFile=secrets/known_hosts \
            -i "$key" -p "$port" -L 127.0.0.1:3100:127.0.0.1:3100 "$login@127.0.0.1"
        ;;
    add)
        : "${LOGIN:?Укажите LOGIN}" "${ROLE:?Укажите ROLE}" "${PUBKEY:?Укажите PUBKEY}"
        docker compose exec -T api /shop staff-add "$LOGIN" "$ROLE" < "$PUBKEY"
        ;;
    revoke)
        : "${LOGIN:?Укажите LOGIN}"
        docker compose exec -T api /shop staff-revoke "$LOGIN"
        ;;
    *) exit 2 ;;
esac
