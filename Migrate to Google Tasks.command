#!/usr/bin/env bash
# Double-click this in Finder to run the migration.
#
# It is safe to run more than once: anything already in Google Tasks is
# skipped by title, so a second run only adds what is missing.
cd "$(dirname "$0")/migrate" || exit 1

echo "tasks4me - migrating from the Microsoft To Do export into Google Tasks"
echo

if ! python3 -c 'import google_auth_oauthlib, requests' 2>/dev/null; then
  echo "Installing the two Python packages this needs..."
  python3 -m pip install --quiet --user google-auth-oauthlib requests || {
    echo "Could not install them. Try: python3 -m pip install google-auth-oauthlib requests"
    echo
    read -r -p "Press Return to close."
    exit 1
  }
  echo
fi

python3 migrate_to_google_tasks.py
status=$?

echo
if [ $status -eq 0 ]; then
  echo "Done. Open tasks4me and hit Cmd-R to refresh."
else
  echo "That did not finish cleanly (exit $status). The output above says why."
fi
read -r -p "Press Return to close."
