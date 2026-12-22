#!/usr/bin/env bash
# usage: press.sh KEY [seconds] -- hold a key in the Big Walk window
d=$(dirname "$0")
"$d/key.sh" "$1" "" down >/dev/null
timeout "${2:-0.15}" tail -f /dev/null
"$d/key.sh" "$1" "" up >/dev/null
