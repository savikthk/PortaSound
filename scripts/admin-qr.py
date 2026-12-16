"""Interactive replacement of the owner's TOTP on the trusted Docker host."""
import base64
import getpass
import json
import secrets
import shutil
import subprocess
import sys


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
    uri = ("otpauth://totp/PortaSound:owner?secret=" + seed +
           "&issuer=PortaSound&algorithm=SHA1&digits=6&period=30")
    print("В Google Authenticator нажмите «+». Можете выбрать любой из двух способов.")
    try:
        if shutil.which("qrencode") and shutil.get_terminal_size().columns >= 65:
            print("1. «Сканировать QR-код». Наведите камеру телефона на квадрат ниже.", flush=True)
            subprocess.run(["qrencode", "-t", "ANSIUTF8", "-m", "4"],
                           input=uri.encode("ascii"), check=False)
        print("Ручной ввод — «Ввести ключ настройки», имя PortaSound, тип «По времени».")
        print(seed, flush=True)
        code = getpass.getpass("Введите 6 цифр из приложения для подтверждения (ввод скрыт). ")
        if len(code) != 6 or not code.isascii() or not code.isdigit():
            sys.exit("Нужны шесть цифр. Настройки не изменены.")
        payload = json.dumps(dict(PublicKey=public_key, Secret=seed, Code=code))
    finally:
        # Clear the visible screen and scrollback on supporting terminals.
        print("\033[2J\033[3J\033[H", end="", flush=True)
    subprocess.run(["docker", "compose", "run", "--rm", "--no-deps", "-T",
                    "api", "/shop", "reset-owner-totp"], input=payload, text=True, check=True)
    print("Готово. Запустите make admin заново и войдите со следующим кодом из приложения.")


if __name__ == "__main__":
    try:
        main()
    except (KeyboardInterrupt, EOFError, subprocess.CalledProcessError):
        sys.exit("Настройка прервана. Если меняли ключ, проверьте вход перед повтором.")
