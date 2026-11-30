#!/usr/bin/env bash
# Creates all Career Counsellor tables in Supabase from supabase/schema.sql (idempotent: safe to re-run).
# Needs ONE of these in .env.local:
#   SUPABASE_DB_URL=postgresql://postgres.<ref>:<password>@<host>:5432/postgres   (Supabase → Connect → Session pooler URI)
#   SUPABASE_ACCESS_TOKEN=sbp_...                                                  (supabase.com → Account → Access Tokens)
set -euo pipefail
cd "$(dirname "$0")/.."
get() { tr -d '\r' < .env.local | grep -E "^$1=" | head -1 | cut -d= -f2- | sed -E 's/^"(.*)"$/\1/'; }
SCHEMA=supabase/schema.sql
URL=$(get NEXT_PUBLIC_SUPABASE_URL || true)
REF=$(echo "$URL" | sed -E 's#https://([a-z0-9]+)\.supabase\.co.*#\1#')
DB_URL=$(get SUPABASE_DB_URL || true)
TOKEN=$(get SUPABASE_ACCESS_TOKEN || true)

if [ -n "$DB_URL" ]; then
  echo "→ Applying schema via database connection…"
  psql "$DB_URL" -v ON_ERROR_STOP=1 -q -f "$SCHEMA"
elif [ -n "$TOKEN" ]; then
  echo "→ Applying schema via Supabase Management API (project $REF)…"
  python3 - "$TOKEN" "$REF" "$SCHEMA" <<'PY'
import json, sys, urllib.request, urllib.error
token, ref, path = sys.argv[1:4]
req = urllib.request.Request(f"https://api.supabase.com/v1/projects/{ref}/database/query", method="POST",
    data=json.dumps({"query": open(path).read()}).encode(),
    headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json", "User-Agent": "career-counsellor-setup"})
try:
    urllib.request.urlopen(req, timeout=60).read(); print("  schema applied")
except urllib.error.HTTPError as e:
    print("  failed:", e.code, e.read().decode()[:400]); sys.exit(1)
PY
else
  echo "Add SUPABASE_DB_URL or SUPABASE_ACCESS_TOKEN to .env.local, then re-run: npm run db:setup"; exit 1
fi

echo "→ Verifying tables through the API…"
KEY=$(get SUPABASE_SERVICE_ROLE_KEY)
ok=1
for t in cc_users cc_counselling_sessions cc_report_reviews cc_feedback cc_activity_logs cc_memories cc_automations cc_password_resets cc_error_logs; do
  code=$(curl -s -o /dev/null -w "%{http_code}" "$URL/rest/v1/$t?select=*&limit=1" -H "apikey: $KEY" -H "Authorization: Bearer $KEY")
  printf "  %-26s %s\n" "$t" "$([ "$code" = 200 ] && echo ready || { ok=0; echo "missing ($code)"; })"
done
[ $ok = 1 ] && echo "✔ Supabase is ready." || { echo "Some tables are not visible yet (the API cache can take ~1 min). Re-run to check."; exit 1; }
