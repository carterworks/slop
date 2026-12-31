#!/usr/bin/env bash
# Runs the real server and the real command against a throwaway folder. Everything it makes is under
# one temporary folder, which it removes. BIG sets the size of the large file in MiB.
set -euo pipefail
cd "$(dirname "$0")/.."

work=$(mktemp -d)
server=
trap '[[ -z $server ]] || kill "$server" 2>/dev/null || true; rm -rf "$work"' EXIT
export XDG_CONFIG_HOME=$work/config
unset COPPERMIND_URL COPPERMIND_TOKEN COPPERMIND_DIR COPPERMIND_LISTEN COPPERMIND_PUBLIC_URL
bin=${COPPERMIND_BIN:-$work/coppermind}
[[ -n ${COPPERMIND_BIN:-} ]] || blood build coppermind.main --dev -o "$bin" >/dev/null

passed=0 failed=0
is() { # is WHAT GOT WANTED
  if [[ $2 == "$3" ]]; then passed=$((passed + 1)); else
    failed=$((failed + 1))
    printf 'FAILED  %s\n  got     %s\n  wanted  %s\n' "$1" "$2" "$3"
  fi
}
has() { # has WHAT TEXT PART
  if [[ $2 == *"$3"* ]]; then passed=$((passed + 1)); else
    failed=$((failed + 1))
    printf 'FAILED  %s\n  no %q in: %s\n' "$1" "$3" "${2:0:400}"
  fi
}

store=$work/store port=$((20000 + RANDOM % 20000)) url=
start() {
  "$bin" serve --dir "$store" --listen "127.0.0.1:$port" 2>>"$work/log" &
  server=$!
  url=http://127.0.0.1:$port
  for _ in {1..100}; do curl -s -o /dev/null "$url/icon.svg" && return; sleep .05; done
  cat "$work/log"; exit 1
}
status() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
browser() { curl -s -b "$work/jar" -H "Origin: $url" "$@"; }
agent() { curl -s -H "Authorization: Bearer $token" "$@"; }
id_of() { basename "$1"; }

start
code=$("$bin" sign-in --dir "$store" --url "$url" 2>/dev/null); code=${code#*code=}

# ---- Signing in
is 'the first page asks to sign in' "$(status "$url/")" 401
is 'looking at the link does not use it up' "$(status "$url/sign-in?code=$code")" 200
is 'another site cannot sign in' "$(status -H 'Origin: http://evil.example' -d "code=$code" "$url/sign-in")" 403
is 'a wrong code is refused' "$(status -H "Origin: $url" -d code=nope "$url/sign-in")" 403
head=$(curl -s -i -c "$work/jar" -H "Origin: $url" -d "code=$code" "$url/sign-in")
has 'the code signs a browser in' "$head" '303 See Other'
has 'scripts cannot read the cookie' "$head" 'HttpOnly'
is 'the code works once' "$(status -H "Origin: $url" -d "code=$code" "$url/sign-in")" 403
token=$(browser -d name=Agent "$url/tokens" | grep -o 'cm_[a-z2-7]*' | head -1)
"$bin" connect "$url" <<<"$token" >/dev/null 2>&1
is 'only its owner can read the saved token' "$(stat -c %a "$XDG_CONFIG_HOME/coppermind/connection.json")" 600
is 'the token is not stored on the server' "$(grep -rc "${token#cm_}" "$store/.coppermind/tokens.json" || true)" 0

# ---- Adding and fetching
mkdir "$work/in"
cd "$work/in"
printf '# Notes\n\n[bad](javascript:alert(1)) <script>alert(1)</script> [good](https://example.com)\n' >notes.md
printf '<script>fetch("/tokens")</script>' >evil.html
printf '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>' >evil.svg
printf 'not a picture' >broken.png
ffmpeg -v error -f lavfi -i testsrc2=s=1280x720:d=2 -pix_fmt yuv420p clip.mp4
ffmpeg -v error -f lavfi -i mandelbrot=s=1600x900 -frames:v 1 picture.png
printf '#EXTM3U\n#EXTINF:1,\nfile:///etc/passwd\n' >playlist.mp4
cd - >/dev/null

notes=$("$bin" add "$work/in/notes.md" -d 'Weekly report' -t Work -t 'two words')
is 'add prints a link' "$notes" "$url/f/$(id_of "$notes")"
is 'info knows the machine' "$("$bin" info "$notes" | grep -c "\"machine\": *\"$(hostname)\"")" 1
is 'search by description and tag' "$("$bin" search weekly '#work' | cut -d' ' -f1)" "$notes"
is 'search finds only whole tags' "$("$bin" search '#wor')" ''
is 'get to standard output' "$("$bin" get "$notes" -o - | cksum)" "$(cksum <"$work/in/notes.md")"
mkdir "$work/out"
is 'get into a folder' "$("$bin" get "$notes" -o "$work/out")" "$work/out/notes.md"
if "$bin" get "$notes" -o "$work/out" 2>/dev/null; then is 'get does not replace a file unasked' yes no; else passed=$((passed + 1)); fi
piped=$(printf 'piped' | "$bin" add - --name '../../../escape.txt')
is 'a path in a name is dropped' "$("$bin" info "$piped" | grep -c '"name": *"escape.txt"')" 1
is 'nothing was written elsewhere' "$(find "$work" -name escape.txt)" "$store/Files/escape.txt"
is 'the stored file is an ordinary file' "$(cksum <"$store/Files/notes.md")" "$(cksum <"$work/in/notes.md")"
for bad in '..%2F..%2Ftokens.json' '..%00' '%2e%2e' '../../tokens.json'; do
  is "an id cannot be a path: $bad" "$(status --path-as-is -H "Authorization: Bearer $token" "$url/api/files/$bad/content")" 404
done
is 'chunked upload' "$(printf 'in chunks' | agent -T - -X POST "$url/api/files?name=chunked.txt" | grep -o '"size":[0-9]*')" '"size":9'

# ---- What a token may not do
is 'no token, no list' "$(status "$url/api/files")" 401
is 'a wrong token' "$(status -H 'Authorization: Bearer cm_wrong' "$url/api/files")" 401
for path in "f/$(id_of "$notes")/trash" "f/$(id_of "$notes")/delete" "f/$(id_of "$notes")/details" tokens; do
  is "a token cannot post to $path" "$(status -H "Origin: $url" -H "Authorization: Bearer $token" -d name=x "$url/$path")" 403
done
is 'a token does not work as a cookie' "$(status -H "Cookie: coppermind=$token" "$url/")" 401
is 'another site cannot upload with the cookie' "$(status -b "$work/jar" -H 'Origin: http://evil.example' -d x "$url/api/files?name=x")" 403
is 'nor a request without an origin' "$(status -b "$work/jar" -d x "$url/api/files?name=x")" 403
is 'nor another port of this machine' "$(status -b "$work/jar" -H 'Origin: http://127.0.0.1:1' -d x "$url/f/$(id_of "$notes")/trash")" 403

# ---- Untrusted files
html=$("$bin" add "$work/in/evil.html") svg=$("$bin" add "$work/in/evil.svg")
has 'HTML is sent as text' "$(agent -D - -o /dev/null "$url/api/files/$(id_of "$html")/content")" 'Content-Type: text/plain'
has 'SVG is sandboxed' "$(agent -D - -o /dev/null "$url/api/files/$(id_of "$svg")/content")" 'Content-Security-Policy: sandbox '
page=$(agent -D - "$url/api/files/$(id_of "$notes")/preview")
has 'Markdown is sandboxed' "$page" 'Content-Security-Policy: sandbox '
has 'Markdown keeps good links' "$page" 'href="https://example.com"'
is 'Markdown drops scripts' "$(grep -cE '<script|href="javascript' <<<"$page" || true)" 0
odd=$(agent -d x "$url/api/files?name=%22%3E%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E%0D%0AX-Evil%3A1.txt")
odd=$(grep -o '"id":"[^"]*' <<<"$odd" | cut -c7-)
is 'a name cannot add a tag to a page' "$(browser "$url/" "$url/f/$odd" | grep -c '<img src=x' || true)" 0
is 'a name cannot add a header' "$(agent -D - -o /dev/null "$url/api/files/$odd/content" | grep -ci '^X-Evil' || true)" 0

# ---- Previews
clip=$("$bin" add "$work/in/clip.mp4") picture=$("$bin" add "$work/in/picture.png")
for f in "$clip" "$picture"; do
  is "a thumbnail of $("$bin" info "$f" | grep '"name"')" "$(agent "$url/api/files/$(id_of "$f")/thumbnail" | file - | grep -c 'JPEG.* 640x360')" 1
done
for name in broken.png playlist.mp4; do
  f=$("$bin" add "$work/in/$name")
  is "no thumbnail of $name" "$(status -H "Authorization: Bearer $token" "$url/api/files/$(id_of "$f")/thumbnail")" 404
done
is 'a broken file does not stop the server' "$(kill -0 "$server" && echo running)" running

# ---- Ranges and conditions
at=$url/api/files/$(id_of "$picture")/content
is 'a range' "$(agent -r 100-199 "$at" | cksum)" "$(tail -c +101 "$work/in/picture.png" | head -c 100 | cksum)"
is 'the last bytes' "$(agent -r -50 "$at" | cksum)" "$(tail -c 50 "$work/in/picture.png" | cksum)"
is 'a range past the end' "$(status -H "Authorization: Bearer $token" -r 99999999- "$at")" 416
etag=$(agent -I "$at" | tr -d '\r' | sed -n 's/^ETag: //p')
is 'an unchanged file' "$(status -H "Authorization: Bearer $token" -H "If-None-Match: $etag" "$at")" 304
is 'a range of another version' "$(status -H "Authorization: Bearer $token" -r 0-9 -H 'If-Range: "old"' "$at")" 200

# ---- Broken requests
# shellcheck disable=SC2016
raw() { timeout 5 bash -c 'exec 3<>"/dev/tcp/127.0.0.1/$1"; printf "$2" >&3; head -1 <&3' _ "$port" "$1" | tr -d '\r'; }
has 'both lengths at once' "$(raw 'POST /api/files HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n')" ' 400 '
has 'not HTTP' "$(raw 'hello\r\n\r\n')" ' 400 '
is 'a form that is too large' "$(head -c 100000 /dev/zero | status -b "$work/jar" -H "Origin: $url" --data-binary @- "$url/tokens")" 413
count=$(find "$store/Files" -type f | wc -l)
{ printf 'POST /api/files?name=cut.bin HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer %s\r\nContent-Length: 1000\r\n\r\nonly this' "$token"; sleep .3; } >"/dev/tcp/127.0.0.1/$port"
sleep .3
is 'an upload that breaks off leaves nothing' "$(find "$store/Files" -type f | wc -l) $(find "$store/.coppermind/incoming" -type f | wc -l)" "$count 0"

# ---- Trash
form() { browser -o /dev/null -w '%{http_code}' -X POST "$url/$1"; }
n=$(id_of "$notes")
is 'a file outside the trash is not deleted' "$(form "f/$n/delete") $(ls "$store/Files/notes.md")" "404 $store/Files/notes.md"
is 'to the trash' "$(form "f/$n/trash") $(cat "$store/Trash/$n/notes.md" | cksum)" "303 $(cksum <"$work/in/notes.md")"
is 'the list leaves it out' "$("$bin" search weekly)" ''
has 'the trash shows it' "$(browser "$url/?trash=1")" "/f/$n"
is 'and back' "$(form "f/$n/restore") $("$bin" search weekly | cut -d' ' -f1)" "303 $notes"
form "f/$n/trash" >/dev/null
is 'deleted for good' "$(form "f/$n/delete") $(status -b "$work/jar" "$url/f/$n") $(find "$store" -path "*$n*" | wc -l)" '303 404 0'

# ---- A large file, and the memory it takes
big=${BIG:-1024}
head -c "${big}M" /dev/urandom >"$work/in/big.bin"
link=$("$bin" add "$work/in/big.bin")
"$bin" get "$link" -o "$work/out/big.bin" >/dev/null
sums=$(printf '%s\0' "$work/in/big.bin" "$store/Files/big.bin" "$work/out/big.bin" | xargs -0 -n1 -P3 sha256sum | cut -d' ' -f1)
is "$big MiB arrive and come back whole" "$(wc -l <<<"$sums") $(sort -u <<<"$sums" | wc -l)" '3 1'
peak=$(awk '/VmHWM/ {print $2}' "/proc/$server/status")
is "the server stays under 64 MB (it took $peak kB)" "$((peak < 65536))" 1

# ---- A restart, and revoking
kill "$server"; wait "$server" 2>/dev/null || true
start
is 'files are there after a restart' "$("$bin" search big.bin | cut -d' ' -f1)" "$link"
printf 'by hand' >"$store/Files/by hand.txt"
has 'a file put in the folder by hand is listed' "$("$bin" list)" 'by hand.txt'
revoke=$(browser "$url/tokens" | grep -o 'tokens/[a-z0-9]*/revoke' | head -1)
form "$revoke" >/dev/null
if "$bin" list 2>"$work/err"; then is 'a revoked token is refused' yes no; else has 'a revoked token is refused' "$(<"$work/err")" 'Send a token'; fi
is 'signing out' "$(form sign-out) $(status -b "$work/jar" "$url/")" '303 401'

echo "$passed passed, $failed failed; the server's peak memory was $peak kB with a file of $big MiB"
((failed == 0))
