#!/usr/bin/env bash
# Creates the first super user on a database, from your own computer. Run it once per database.
#   bash scripts/create-super-user.sh [email] ["Full Name"]
# It asks for what is missing: the connection settings of the project (typed, never saved to a file) and the email and name.
# Values already in your shell or in .env are used without asking. The temporary password is shown once: copy it, then
# change it at the first login. Do not run this in CI: the password would end up in a public log.
set -euo pipefail
cd "$(dirname "$0")/.."

# Reads a setting unless it is already set (in the shell or in .env). Secrets are typed without showing them.
ask() { # name, prompt, secret(yes|no)
  local name=$1 prompt=$2 secret=${3:-no} value=${!1:-}
  if [ -z "$value" ] && [ -f .env ]; then
    value=$(grep -E "^${name}=" .env | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' || true)
  fi
  if [ -z "$value" ]; then
    if [ "$secret" = yes ]; then read -r -s -p "$prompt: " value; echo; else read -r -p "$prompt: " value; fi
  fi
  [ -n "$value" ] || { echo "$name is required." >&2; exit 1; }
  export "$name=$value"
}

echo "Super user for the database you point at below. Nothing typed here is saved."
ask DIRECT_URL "DIRECT_URL (session pooler, port 5432, ending ?schema=hms)" yes
ask NEXT_SUPABASE_URL "NEXT_SUPABASE_URL (https://<project-ref>.supabase.co)"
ask SUPABASE_SECRET_KEY "SUPABASE_SECRET_KEY (secret key, bypasses row-level security)" yes

case "$DIRECT_URL" in
  *schema=hms*) ;;
  *) echo "DIRECT_URL must end with ?schema=hms" >&2; exit 1 ;;
esac

email=${1:-}
name=${2:-}
[ -n "$email" ] || read -r -p "Email of the super user: " email
[ -n "$name" ] || read -r -p "Full name: " name

host=$(printf '%s' "$DIRECT_URL" | sed -E 's#^[a-z]+://[^@]*@([^/?]+).*#\1#')
echo
echo "About to create a super user on: $host"
read -r -p "Email $email, name \"$name\". Type yes to continue: " answer
[ "$answer" = yes ] || { echo "Cancelled."; exit 1; }

[ -d node_modules ] || npm ci
npm run --silent user:create-super -- "$email" "$name"
