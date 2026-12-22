#!/usr/bin/env bash
# usage: screen-lock.sh take WHO APPID  -- waits up to 8 minutes for the screen, then holds it as
#                                         WHO, who is about to launch Steam app APPID, and prints a
#                                         token, once. Keep it to yourself, and pass it as
#                                         GBSP_SCREEN_TOKEN to the other commands and the launchers.
#        GBSP_SCREEN_TOKEN=TOKEN screen-lock.sh renew APPID
#                                       -- exits 0 and renews the lock if TOKEN holds it for APPID,
#                                          else says who holds it, exiting 1. Launchers run it.
#        GBSP_SCREEN_TOKEN=TOKEN screen-lock.sh check APPID
#                                       -- the same without renewing, for scripts that send input
#        GBSP_SCREEN_TOKEN=TOKEN screen-lock.sh release [--leaving-the-game-open]
#                                       -- gives it up, and refuses while the window of its app is
#                                          open unless told to leave the game open
#        screen-lock.sh status          -- says who holds it, exiting 1 if no one does
# This PC has one screen, and an agent drives a game over many shell commands, so the lock is a
# file that outlives the shell that took it. WHO is only for messages: the token is what shows an
# agent holds the lock, and no message prints it. Any look at the lock that finds its app's window
# open records the window as seen, so a lock is never stale while its game is open. A holder that
# died without releasing is taken over, with a warning, once the lock has gone 10 minutes without
# being renewed or its window seen.
set -u
# One fixed path, so that every agent's lock is the same file.
lock=/run/user/$(id -u)/gbsp-screen.lock
wait_minutes=8 grace=600
fail() { echo "$*" >&2; exit 1; }

# Every look at the lock, and every change to it, happens under this flock, so two agents never
# both see a free or stale lock and both take it.
guard() { { exec 9>> "$lock.guard"; } 2> /dev/null || fail "cannot open $lock.guard, so the screen lock cannot be used"; flock 9; }
unguard() { flock -u 9; }

# The lock file is one line: SINCE SEEN APPID TOKEN WHO, SEEN being when it was last renewed or
# its app's window last seen.
read_lock() { [ -s "$lock" ] && read -r since seen appid token who < "$lock" && [ -n "$who" ]; }
write_lock() {
  { echo "$since $seen $appid $token $who" > "$lock.new" && mv -f "$lock.new" "$lock"; } 2> /dev/null ||
    fail "cannot write the screen lock $lock"
}
describe() { echo "$who since $(date -d "@$since" +%T), for app $appid"; }
window_open() { hyprctl clients -j | jq -e --arg c "steam_app_$1" 'any(.[]; .class == $c)' > /dev/null; }
saw_window() { window_open "$appid" && { seen=$(date +%s); write_lock; }; }
stale() {
  saw_window && return 1
  local idle=$(( $(date +%s) - seen ))
  [ "$idle" -gt "$grace" ] || return 1
  echo "app $appid has no window, and the lock was last renewed or its window seen $(( idle / 60 )) minutes ago"
}

take() {
  local me=$1 app=$2 deadline=$(( $(date +%s) + wait_minutes * 60 )) last="" why now
  while :; do
    guard
    why=""
    if ! read_lock || why=$(stale); then
      [ -n "$why" ] && echo "warning: taking the screen over from $(describe): $why" >&2
      since=$(date +%s) seen=$(date +%s) appid=$app who=$me
      token=$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n')
      write_lock
      unguard
      echo "the screen is held by $me for app $app. Its token, printed only now:"
      echo "$token"
      return 0
    fi
    now=$(describe)
    unguard
    [ "$now" != "$last" ] && echo "waiting for the screen, held by $now"
    last=$now
    [ "$(date +%s)" -ge "$deadline" ] && { echo "gave up after $wait_minutes minutes: the screen is held by $now" >&2; return 1; }
    timeout 5 tail -f /dev/null
  done
}

holds() {
  if [ -z "${GBSP_SCREEN_TOKEN:-}" ]; then echo "set GBSP_SCREEN_TOKEN to the token screen-lock.sh take printed" >&2; return 1; fi
  if ! read_lock; then echo "no one holds the screen; take it with screen-lock.sh take WHO APPID" >&2; return 1; fi
  if [ "$token" != "$GBSP_SCREEN_TOKEN" ]; then
    echo "the screen is held by $(describe), and GBSP_SCREEN_TOKEN is not the token take printed for it" >&2; return 1; fi
  if [ -n "${1:-}" ] && [ "$appid" != "$1" ]; then echo "the screen is held by $(describe), not for app $1" >&2; return 1; fi
}
renew() { guard; holds "$1" || return 1; seen=$(date +%s); write_lock; }
check() { guard; holds "$1" || return 1; saw_window; return 0; }

release() {
  guard
  holds || return 1
  if [ -z "$1" ] && window_open "$appid"; then
    echo "app $appid still has a window: close it with close.sh $appid before releasing the screen" >&2; return 1; fi
  rm -f "$lock"; echo "released the screen from $who"
}

status() {
  guard
  if ! read_lock; then echo "no one holds the screen"; return 1; fi
  saw_window
  echo "held by $(describe), last renewed or its window seen at $(date -d "@$seen" +%T)"
}

usage() { sed -n '2,14p' "$0" >&2; exit 2; }
case "$#:${1:-}:${2:-}" in
  3:take:?*) [[ $2 =~ ^[^[:space:]]+$ && $3 =~ ^[0-9]+$ ]] || { echo "WHO must have no spaces, and APPID is a number" >&2; exit 2; }
             take "$2" "$3" ;;
  2:renew:?* | 2:check:?*) "$1" "$2" ;;
  1:release: | 2:release:--leaving-the-game-open) release "${2:-}" ;;
  1:status:) status ;;
  *) usage ;;
esac
