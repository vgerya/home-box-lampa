#!/bin/bash
# Установка «Хоум Бокс Лампа» на телевизор Samsung с Mac через официальные инструменты Tizen.
#   bash tizen-install.sh IP-телевизора [имя-профиля-сертификата]
# Перед запуском: режим разработчика на ТВ (Приложения -> 12345) и сертификат Samsung (см. README).
set -u
cd "$(dirname "$0")" || exit 1
say()  { printf '\n\033[1m%s\033[0m\n' "$*"; }
die()  { printf '\n\033[31mНе получилось:\033[0m %s\n' "$1" >&2; shift; for l in "$@"; do printf '  %s\n' "$l" >&2; done; exit 1; }

TV="${1:-}"; PROFILE="${2:-}"; APP_ID="HBoxLampa1.HomeBox"
if [ -z "$TV" ]; then printf 'IP-адрес телевизора (Настройки -> Общие -> Сеть -> Состояние сети -> Настройки IP): '; read -r TV; fi
echo "$TV" | grep -Eq '^[0-9]{1,3}(\.[0-9]{1,3}){3}$' || die "«$TV» не похоже на IP-адрес." "Пример: 192.168.1.50"

WGT=""
for f in ./HomeBoxLampa-TV.wgt ../dist-out/HomeBoxLampa-TV.wgt; do [ -f "$f" ] && WGT="$f" && break; done
[ -n "$WGT" ] || die "Рядом нет файла HomeBoxLampa-TV.wgt." "Положите его в одну папку с этим скриптом."

# --- инструменты ---
find_tool() { # имя, относительный путь внутри SDK
  if [ -n "${TIZEN_SDK:-}" ] && [ -x "$TIZEN_SDK/$2" ]; then echo "$TIZEN_SDK/$2"; return; fi
  if command -v "$1" >/dev/null 2>&1; then command -v "$1"; return; fi
  if [ -x "$HOME/tizen-studio/$2" ]; then echo "$HOME/tizen-studio/$2"; return; fi
  # расширение VS Code ставит SDK в свою папку, её расположение зависит от версии
  find "$HOME" -maxdepth 7 -path "$HOME/Library" -prune -o -type f -path "*/$2" -print 2>/dev/null | head -n 1
}
SDB="$(find_tool sdb tools/sdb)"; TIZEN="$(find_tool tizen tools/ide/bin/tizen)"
[ -n "$SDB" ] && [ -n "$TIZEN" ] || die "Не найдены инструменты Tizen (sdb и tizen)." \
  "Поставьте Tizen Studio с расширениями «TV Extensions» и «Samsung Certificate Extension»" \
  "или расширение «Tizen TV» для VS Code." "Если SDK в необычной папке: TIZEN_SDK=/путь/к/sdk bash $0 $TV" \
  "Проще без SDK: программа Apps2Samsung, см. README."
echo "sdb:   $SDB"; echo "tizen: $TIZEN"

# --- сертификат ---
LIST="$("$TIZEN" security-profiles list 2>&1)"
if [ -z "$PROFILE" ]; then
  # активный профиль отмечен буквой O в последнем столбце
  PROFILE="$(printf '%s\n' "$LIST" | awk '$NF=="O"{print $1; exit}')"
  [ -n "$PROFILE" ] || die "Не найден активный профиль сертификата." "Создайте сертификат Samsung (не «Tizen») в Certificate Manager." "Или укажите имя вторым параметром: bash $0 $TV ИмяПрофиля" "Сейчас есть:" "$LIST"
fi
printf '%s\n' "$LIST" | grep -Fq -- "$PROFILE" || die "Профиля «$PROFILE» нет." "$LIST"
echo "сертификат: $PROFILE"

# --- телевизор ---
say "Подключаюсь к $TV"
if command -v nc >/dev/null 2>&1 && ! nc -z -G 4 "$TV" 26101 >/dev/null 2>&1; then
  MYIP="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null)"
  die "Телевизор не отвечает на порту 26101." "1. На ТВ: Приложения -> на пульте 12345 -> Developer mode: On -> Host PC IP: ${MYIP:-IP этого Mac}" \
    "2. Полностью перезапустите ТВ: держите кнопку питания, пока не появится логотип Samsung." "3. ТВ и Mac должны быть в одной сети; VPN на Mac выключите."
fi
"$SDB" connect "$TV:26101"; sleep 1
LINE="$("$SDB" devices | grep -F "$TV:26101")"
case "$LINE" in
  *unauthorized*) die "Телевизор не доверяет этому Mac." "Откройте Device Manager и правой кнопкой по ТВ выберите «Permit to install applications», либо перезапустите ТВ." ;;
  *offline*) die "Соединение зависло." "Выполните: $SDB kill-server — и запустите скрипт ещё раз." ;;
  *device*) ;;
  *) die "Телевизор не принял подключение." "Проверьте, что в режиме разработчика указан IP именно этого Mac." ;;
esac

say "Подписываю пакет"
OUT="$(mktemp -d)"; trap 'rm -rf "$OUT"' EXIT
cp "$WGT" "$OUT/in.wgt"; mkdir "$OUT/signed"
LOG="$("$TIZEN" package -t wgt -s "$PROFILE" -o "$OUT/signed" -- "$OUT/in.wgt" 2>&1)" || die "Подпись не удалась." "$LOG"
SIGNED="$(find "$OUT/signed" -name '*.wgt' | head -n 1)"
[ -n "$SIGNED" ] || die "Подпись не создала файл." "$LOG"
unzip -l "$SIGNED" | grep -q 'signature1.xml' || die "В пакете нет подписи." "$LOG"
mv "$SIGNED" "$OUT/signed/HomeBoxLampa.wgt"

say "Устанавливаю (до минуты)"
LOG="$("$TIZEN" install -n HomeBoxLampa.wgt -s "$TV:26101" -- "$OUT/signed" 2>&1)"; CODE=$?
printf '%s\n' "$LOG"
if [ $CODE -ne 0 ] || printf '%s' "$LOG" | grep -Eqi 'install failed|failed to install|error'; then
  if printf '%s' "$LOG" | grep -Eqi 'author|not match'; then
    die "На ТВ уже стоит эта программа с другой подписью." "Удалите её на телевизоре и повторите. Настройки вернутся после синхронизации с Google Диском."
  elif printf '%s' "$LOG" | grep -Eqi 'certificate|signature|118012|invalid'; then
    die "Телевизор не принял сертификат." "Нужен именно сертификат Samsung, и в нём должен быть DUID этого ТВ." "DUID показывает: $SDB -s $TV:26101 shell 0 getduid"
  fi
  die "Установка не прошла." "Освободите место на ТВ, перезапустите его и попробуйте снова."
fi
say "Готово. Запускаю на телевизоре"
"$TIZEN" run -p "$APP_ID" -s "$TV:26101" >/dev/null 2>&1 || echo "Откройте «Хоум Бокс Лампа» в списке приложений ТВ вручную."
