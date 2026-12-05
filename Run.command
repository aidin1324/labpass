#!/bin/bash
set -eu
cd "$(dirname "$0")"
umask 077
if [ ! -x .venv/bin/python ]; then
  python3 -m venv .venv
fi
.venv/bin/python -c 'import flask, psycopg' 2>/dev/null || .venv/bin/python -m pip install -r requirements.txt
./db.sh .venv/bin/python -c 'from app import bootstrap; bootstrap()'
printf 'Local sign-in  admin / %s\n' "$(cat .state/admin)"
if command -v open >/dev/null; then (sleep 1; open http://127.0.0.1:5181/) & fi
exec ./db.sh .venv/bin/python app.py
