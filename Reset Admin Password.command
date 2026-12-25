#!/bin/bash
cd "$(dirname "$0")" || exit 1
export SCHOOL_DATA="$PWD/data"
NODE="$PWD/runtime/node"
if ! "$NODE" -v >/dev/null 2>&1; then NODE="$(command -v node)"; fi
if [ -z "$NODE" ]; then echo "The system could not start. Please see 'Read me first.txt' about the Mac warning, then try again."; read -r -p "Press Enter to close."; exit 1; fi
"$NODE" --disable-warning=ExperimentalWarning app/server/reset-admin.js
read -r -p "Press Enter to close."
