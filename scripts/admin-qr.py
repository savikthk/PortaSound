"""Interactive replacement of the owner's TOTP on the trusted Docker host."""
import base64
import getpass
import json
import secrets
import shutil
import subprocess
import sys


def confirm(public_key, seed, label):
    for attempt in range(3):
        digits = getpass.getpass(f"Код из записи {label} (6 цифр, ввод скрыт) → ")
        code = "".join(digits.split())
        if len(code) == 6 and code.isascii() and code.isdigit():
            payload = json.dumps(dict(PublicKey=public_key, Secret=seed, Code=code))
            # Compose run uses the image ENTRYPOINT (/shop), unlike compose exec.
            result = subprocess.run(
                ["docker", "compose", "run", "--rm", "--no-deps", "-T",
                 "api", "reset-owner-totp"],
                input=payload, text=True, capture_output=True,
            )
            if result.returncode == 0:
                return
            if result.returncode != 42:
                sys.exit("Не удалось подтвердить смену ключа. " + result.stderr.strip())
        if attempt < 2:
            print("Код не подошёл. Проверьте имя записи и автоматическую установку времени "
                  "на телефоне. Дождитесь следующих цифр. QR-код остаётся прежним.")
    sys.exit("Ключ не изменён. При следующем запуске понадобится новый QR-код.")


def main():
    if not all(stream.isatty() for stream in (sys.stdin, sys.stdout, sys.stderr)):
        sys.exit("Запустите make admin-qr в личном терминале.")
    print("Смена второго фактора владельца. Старый ключ действует до проверки нового кода.")
    print("Введите пароль SSH-ключа, если появится запрос passphrase.")
    public_key = subprocess.check_output(
        ["ssh-keygen", "-y", "-f", "secrets/portasound_ed25519"], text=True
    ).strip()
    subprocess.run(["docker", "compose", "build", "--quiet", "api"], check=True)
    seed = base64.b32encode(secrets.token_bytes(20)).decode("ascii")
    label = "owner-" + secrets.token_hex(2)
    uri = f"otpauth://totp/PortaSound:{label}?secret={seed}&issuer=PortaSound"
    print(f"Google Authenticator → «+». Новая запись PortaSound / {label}.")
    try:
        if shutil.which("qrencode") and shutil.get_terminal_size().columns >= 65:
            print("Выберите «Сканировать QR-код». Если квадрат не виден целиком, увеличьте высоту окна.", flush=True)
            subprocess.run(["qrencode", "-t", "ANSIUTF8", "-m", "4"],
                           input=uri.encode("ascii"), check=False)
        print(f"Или выберите «Ввести ключ настройки», имя {label}, тип «По времени».")
        print(seed, flush=True)
        confirm(public_key, seed, label)
    finally:
        # Clear the visible screen and scrollback on supporting terminals.
        print("\033[2J\033[3J\033[H", end="", flush=True)
    print(f"Готово. Активная запись — {label}. Запустите make admin заново "
          "и введите в кабинете следующий код из этой записи.")


if __name__ == "__main__":
    try:
        main()
    except (KeyboardInterrupt, EOFError, subprocess.CalledProcessError):
        sys.exit("Настройка прервана. Если меняли ключ, проверьте вход перед повтором.")
