#!/usr/bin/env python3
"""
Migrate Microsoft To Do lists into Google Tasks.

Reads todo_export.json and recreates each list and its open tasks via the
Google Tasks REST API (https://developers.google.com/workspace/tasks/reference/rest).

Safe to run more than once: existing lists are reused and tasks whose titles
are already present in a list are skipped, so a re-run will not duplicate.

Usage:
    pip install google-auth-oauthlib requests
    python migrate_to_google_tasks.py --dry-run     # show what would happen
    python migrate_to_google_tasks.py               # do it
"""

import argparse
import json
import os
import sys
import time

API = "https://tasks.googleapis.com/tasks/v1"
SCOPES = ["https://www.googleapis.com/auth/tasks"]
HERE = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.dirname(HERE)
TOKEN_FILE = os.path.join(HERE, "token.json")
EXPORT_FILE = os.path.join(HERE, "todo_export.json")


def find_credentials():
    """Look for the OAuth client beside this script, then in the project root."""
    import glob

    if os.environ.get("GOOGLE_CLIENT_SECRET_FILE"):
        return os.environ["GOOGLE_CLIENT_SECRET_FILE"]
    for folder in (HERE, REPO_ROOT):
        for name in ("credentials.json", "client_secret_*.json"):
            hits = sorted(glob.glob(os.path.join(folder, name)))
            if hits:
                return hits[0]
    return None


def authorize():
    """Run the OAuth installed-app flow, caching the token next to this script."""
    try:
        from google.auth.transport.requests import Request
        from google.oauth2.credentials import Credentials
        from google_auth_oauthlib.flow import InstalledAppFlow
    except ImportError:
        sys.exit("Missing dependencies. Run:\n    pip install google-auth-oauthlib requests")

    creds = None
    if os.path.exists(TOKEN_FILE):
        creds = Credentials.from_authorized_user_file(TOKEN_FILE, SCOPES)

    if not creds or not creds.valid:
        if creds and creds.expired and creds.refresh_token:
            creds.refresh(Request())
        else:
            creds_file = find_credentials()
            if not creds_file:
                sys.exit(
                    "No OAuth client found. Looked for credentials.json or "
                    f"client_secret_*.json in:\n  {HERE}\n  {REPO_ROOT}\n"
                    "See README.md for the one-time Google Cloud setup."
                )
            print(f"Using OAuth client: {os.path.basename(creds_file)}")
            flow = InstalledAppFlow.from_client_secrets_file(creds_file, SCOPES)
            creds = flow.run_local_server(port=0)
        with open(TOKEN_FILE, "w") as fh:
            fh.write(creds.to_json())
        os.chmod(TOKEN_FILE, 0o600)

    return creds


class Tasks:
    def __init__(self, creds):
        import requests

        self.s = requests.Session()
        self.s.headers["Authorization"] = f"Bearer {creds.token}"

    def _call(self, method, path, **kw):
        for attempt in range(5):
            r = self.s.request(method, f"{API}{path}", timeout=30, **kw)
            if r.status_code == 429 or r.status_code >= 500:
                time.sleep(2 ** attempt)
                continue
            if not r.ok:
                raise RuntimeError(f"{method} {path} -> {r.status_code}: {r.text[:300]}")
            return r.json() if r.text else {}
        raise RuntimeError(f"{method} {path} kept failing after retries")

    def lists(self):
        out, token = [], None
        while True:
            params = {"maxResults": 100}
            if token:
                params["pageToken"] = token
            page = self._call("GET", "/users/@me/lists", params=params)
            out += page.get("items", [])
            token = page.get("nextPageToken")
            if not token:
                return out

    def create_list(self, title):
        return self._call("POST", "/users/@me/lists", json={"title": title})

    def tasks_in(self, list_id):
        out, token = [], None
        while True:
            params = {"maxResults": 100, "showCompleted": "true", "showHidden": "true"}
            if token:
                params["pageToken"] = token
            page = self._call("GET", f"/lists/{list_id}/tasks", params=params)
            out += page.get("items", [])
            token = page.get("nextPageToken")
            if not token:
                return out

    def insert(self, list_id, body, parent=None):
        # Google takes the parent as a query parameter, not in the body.
        path = f"/lists/{list_id}/tasks"
        if parent:
            path += f"?parent={parent}"
        return self._call("POST", path, json=body)


# Both services ship a default list, named differently: Microsoft calls it
# "Tasks", Google calls it "My Tasks". Migrating by name alone creates a second
# general list beside the one that is already there, and Google's default
# cannot be deleted -- so map it onto the existing one instead.
LIST_ALIASES = {"Tasks": "My Tasks"}


def target_list_name(name):
    return LIST_ALIASES.get(name, name)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true", help="print the plan, change nothing")
    ap.add_argument("--export", default=EXPORT_FILE, help="path to todo_export.json")
    args = ap.parse_args()

    with open(args.export) as fh:
        data = json.load(fh)
    source_lists = [l for l in data["lists"] if l.get("tasks")]

    total = sum(len(l["tasks"]) for l in source_lists)
    print(f"{len(source_lists)} lists, {total} tasks to migrate\n")

    if args.dry_run:
        for l in source_lists:
            tgt = target_list_name(l["name"])
            alias = f"  ->  {tgt}" if tgt != l["name"] else ""
            print(f"  {l['name']}{alias}  ({len(l['tasks'])})")
            for t in l["tasks"]:
                due = f"  [due {t['due']}]" if t.get("due") else ""
                rule = ""
                for line in (t.get("notes") or "").split("\n"):
                    if line.strip().startswith("\U0001F501"):
                        rule = f"  [{line.strip()}]"
                steps = f"  ({len(t['steps'])} steps)" if t.get("steps") else ""
                print(f"      - {t['title']}{due}{rule}{steps}")
        print("\nDry run only. Re-run without --dry-run to apply.")
        return

    api = Tasks(authorize())
    existing = {l["title"]: l["id"] for l in api.lists()}
    created = skipped = 0

    for l in source_lists:
        name = target_list_name(l["name"])
        if name != l["name"]:
            print(f'{l["name"]}: using Google\'s default list "{name}"')
        if name in existing:
            list_id = existing[name]
            print(f"{name}: using existing list")
        else:
            list_id = api.create_list(name)["id"]
            print(f"{name}: created list")

        have = {t.get("title", "") for t in api.tasks_in(list_id)}

        # Google inserts each new task at the top, so go bottom-up to keep order.
        for t in reversed(l["tasks"]):
            if t["title"] in have:
                skipped += 1
                continue
            body = {"title": t["title"]}
            if t.get("notes"):
                body["notes"] = t["notes"]
            if t.get("due"):
                body["due"] = f"{t['due']}T00:00:00.000Z"
            parent = api.insert(list_id, body)
            created += 1
            print(f"    + {t['title']}")
            time.sleep(0.12)

            # To Do checklist items become real Google subtasks, bottom-up for
            # the same reason as above.
            for step in reversed(t.get("steps") or []):
                api.insert(list_id, {"title": step}, parent=parent["id"])
                created += 1
                print(f"        - {step}")
                time.sleep(0.12)

    print(f"\nDone. {created} task(s) created, {skipped} already present.")


if __name__ == "__main__":
    main()
