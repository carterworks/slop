#!/bin/sh
# End-to-end checks against a running kweb instance.
#   dev/e2e.sh                       # local harness on :8080
#   BASE=http://192.168.4.56:8080 dev/e2e.sh   # a Kindle
set -u

BASE="${BASE:-http://127.0.0.1:8080}"
TMP=$(mktemp -d)
FAIL=0

pass() { printf '  ok   %s\n' "$1"; }
fail() { printf '  FAIL %s\n' "$1"; FAIL=1; }

check() {
    label=$1; expected=$2; actual=$3
    if [ "$actual" = "$expected" ]; then pass "$label"; else fail "$label (want $expected, got $actual)"; fi
}

status_of() { curl -s -o /dev/null -w '%{http_code}' -m 20 "$@"; }

echo "kweb e2e — $BASE"

check "page loads" 200 "$(status_of "$BASE/")"
check "status json" 200 "$(status_of "$BASE/api/status")"
check "books json" 200 "$(status_of "$BASE/api/books")"
check "settings json" 200 "$(status_of "$BASE/api/settings")"

SETTINGS=$(curl -s -m 20 "$BASE/api/settings")
COUNT=$(printf '%s' "$SETTINGS" | grep -o '"key":' | wc -l | tr -d ' ')
if [ "$COUNT" -gt 20 ]; then pass "settings schema ($COUNT items)"; else fail "settings schema ($COUNT items)"; fi

for want in copt_font_size copt_line_spacing set_night_mode; do
    if printf '%s' "$SETTINGS" | grep -q "\"key\":\"$want\""; then
        pass "schema has $want"
    else
        fail "schema missing $want"
    fi
done

if printf '%s' "$SETTINGS" | grep -q '"kind":"select"'; then pass "select kinds"; else fail "no select kinds"; fi
if printf '%s' "$SETTINGS" | grep -q '"kind":"number"'; then pass "number kinds"; else fail "no number kinds"; fi

check "unknown setting rejected" 400 \
    "$(status_of -X POST -d '{"key":"definitely_not_a_setting","value":1}' "$BASE/api/settings")"
check "bad type rejected" 400 \
    "$(status_of -X POST -d '{"key":"copt_font_size","value":"huge"}' "$BASE/api/settings")"

# upload / list / cover / delete round trip. Two files in one request: the
# multipart stream must hand over consecutive parts without skipping headers.
book_count() {
    curl -s -m 20 "$BASE/api/status" | node -e '
      let s = "";
      process.stdin.on("data", d => s += d).on("end", () => console.log(JSON.parse(s).books));
    '
}
BEFORE=$(book_count)
printf 'e2e test book\n' > "$TMP/e2e-test.txt"
printf 'e2e second book\n' > "$TMP/e2e-test-2.txt"
check "upload" 200 "$(status_of -F "files=@$TMP/e2e-test.txt" -F "files=@$TMP/e2e-test-2.txt" "$BASE/api/upload")"
check "status count after upload" "$((BEFORE + 2))" "$(book_count)"
LIST=$(curl -s -m 20 "$BASE/api/books")
if printf '%s' "$LIST" | grep -q 'e2e-test.txt' && printf '%s' "$LIST" | grep -q 'e2e-test-2.txt'; then
    pass "uploaded books listed"
else
    fail "uploaded book missing"
fi
check "delete" 200 "$(status_of -X POST -d '{"path":"e2e-test.txt"}' "$BASE/api/delete")"
check "delete second" 200 "$(status_of -X POST -d '{"path":"e2e-test-2.txt"}' "$BASE/api/delete")"
check "status count after delete" "$BEFORE" "$(book_count)"
LIST=$(curl -s -m 20 "$BASE/api/books")
if printf '%s' "$LIST" | grep -q 'e2e-test'; then fail "delete left the file"; else pass "deleted"; fi
check "traversal rejected" 400 \
    "$(status_of -X POST -d '{"path":"../../etc/passwd"}' "$BASE/api/delete")"

# settings round trip: pick one range and one enum out of the live schema
roundtrip() {
    node -e '
      const base = process.argv[1], kind = process.argv[2];
      (async () => {
        const get = async p => (await fetch(base + p)).json();
        const post = async body => {
          const r = await fetch(base + "/api/settings", { method: "POST", body: JSON.stringify(body) });
          return r.status;
        };
        const before = (await get("/api/settings")).items;
        const item = before.find(i => {
          if (!i.key.startsWith("copt_")) return false;
          if (i.kind !== kind || i.value == null) return false;
          if (kind === "select") return (i.options || []).some(o => String(o.value) !== String(i.value));
          return i.max > i.min;
        });
        if (!item) { console.log("SKIP no usable " + kind + " item"); process.exit(0); }
        let target;
        if (kind === "number") {
          const clamp = v => Math.max(item.min, Math.min(item.max, v));
          target = clamp(item.value + (item.step || 1) * 2);
          if (target === item.value) target = clamp(item.value - (item.step || 1) * 2);
        } else {
          target = item.options.find(o => String(o.value) !== String(item.value)).value;
        }
        const status = await post({ key: item.key, value: target });
        const after = (await get("/api/settings")).items.find(i => i.key === item.key);
        const ok = status === 200 && String(after.value) === String(target);
        await post({ key: item.key, value: item.value });
        console.log((ok ? "ok   " : "FAIL ") + item.key + ": " + item.value + " -> " + target +
          (ok ? "" : " (status " + status + ", read " + after.value + ")"));
        process.exit(ok ? 0 : 1);
      })();
    ' "$BASE" "$1"
}

if roundtrip number; then pass "number round trip"; else fail "number round trip"; fi
if roundtrip select; then pass "select round trip"; else fail "select round trip"; fi

# toggle a boolean up and back
check "set night_mode" 200 "$(status_of -X POST -d '{"key":"set_night_mode","value":true}' "$BASE/api/settings")"
check "set night_mode back" 200 "$(status_of -X POST -d '{"key":"set_night_mode","value":false}' "$BASE/api/settings")"

rm -rf "$TMP"
if [ "$FAIL" -ne 0 ]; then
    echo "FAILED"
    exit 1
fi
echo "all checks passed"
