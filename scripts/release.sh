#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"

ENV_FILE="${PROJECT_ROOT}/.env"

# Read a value from .env without sourcing it (avoids executing arbitrary content).
# Existing environment variables take precedence over .env entries.
load_env() {
  local key="$1"
  [[ -f "$ENV_FILE" ]] || return 0
  local value
  value=$(grep -E "^${key}=" "$ENV_FILE" | head -1 | cut -d'=' -f2-)
  value="${value%\"}"
  value="${value#\"}"
  printf '%s' "$value"
}

# ---------------- Credentials ----------------
# Apple notarization (optional but strongly recommended for distribution).
# Method 1: a notarytool keychain profile. Method 2: App Store Connect API key.
# Method 3: Apple ID + app-specific password. The afterSign hook (build/notarize.cjs)
# picks whichever is present, in that order.
APPLE_KEYCHAIN_PROFILE="${APPLE_KEYCHAIN_PROFILE:-$(load_env APPLE_KEYCHAIN_PROFILE)}"
APPLE_API_KEY="${APPLE_API_KEY:-$(load_env APPLE_API_KEY)}"
APPLE_API_KEY_ID="${APPLE_API_KEY_ID:-$(load_env APPLE_API_KEY_ID)}"
APPLE_API_ISSUER="${APPLE_API_ISSUER:-$(load_env APPLE_API_ISSUER)}"
APPLE_ID="${APPLE_ID:-$(load_env APPLE_ID)}"
APPLE_APP_SPECIFIC_PASSWORD="${APPLE_APP_SPECIFIC_PASSWORD:-$(load_env APPLE_APP_SPECIFIC_PASSWORD)}"
APPLE_TEAM_ID="${APPLE_TEAM_ID:-$(load_env APPLE_TEAM_ID)}"
# Optional: pin a specific signing identity, e.g. "Developer ID Application: NAME (TEAMID)".
CSC_NAME="${CSC_NAME:-$(load_env CSC_NAME)}"
# Optional: GitHub token. If unset, the gh CLI's own auth is used.
GH_TOKEN="${GH_TOKEN:-$(load_env GH_TOKEN)}"

export APPLE_KEYCHAIN_PROFILE APPLE_API_KEY APPLE_API_KEY_ID APPLE_API_ISSUER
export APPLE_ID APPLE_APP_SPECIFIC_PASSWORD APPLE_TEAM_ID
[[ -n "$CSC_NAME" ]] && export CSC_NAME
[[ -n "$GH_TOKEN" ]] && export GH_TOKEN

cd "$PROJECT_ROOT"

VERSION=$(node -p "require('./package.json').version")
PRODUCT_NAME=$(node -p "require('./package.json').build.productName")
TAG="v${VERSION}"

# ---------------- Args ----------------
SKIP_BUILD=false
DRAFT=false
PRERELEASE=false
for arg in "$@"; do
  case "$arg" in
    --skip-build) SKIP_BUILD=true ;;
    --draft)      DRAFT=true ;;
    --prerelease) PRERELEASE=true ;;
    -h|--help)
      cat <<EOF
Usage: npm run release -- [options]

Builds a signed (and notarized, if credentials are present) macOS DMG and
publishes it as a GitHub release tagged ${TAG}.

Options:
  --skip-build   Reuse the existing dist/ artifacts instead of rebuilding
  --draft        Create the GitHub release as a draft
  --prerelease   Mark the GitHub release as a pre-release
  -h, --help     Show this help
EOF
      exit 0
      ;;
    *) echo "Unknown option: $arg (try --help)"; exit 1 ;;
  esac
done

# ---------------- Preflight ----------------
if ! security find-identity -v -p codesigning | grep -q "Developer ID Application"; then
  echo "Error: No 'Developer ID Application' identity found in the login keychain."
  echo "       Import your Developer ID certificate before releasing."
  exit 1
fi

if ! gh auth status >/dev/null 2>&1; then
  echo "Error: gh CLI is not authenticated. Run 'gh auth login' or set GH_TOKEN in .env."
  exit 1
fi

NOTARIZE=false
if [[ -n "$APPLE_KEYCHAIN_PROFILE" ]]; then
  echo "Notarization: ENABLED (keychain profile \"${APPLE_KEYCHAIN_PROFILE}\")"
  NOTARIZE=true
elif [[ -n "$APPLE_API_KEY" && -n "$APPLE_API_KEY_ID" && -n "$APPLE_API_ISSUER" ]]; then
  echo "Notarization: ENABLED (App Store Connect API key)"
  NOTARIZE=true
elif [[ -n "$APPLE_ID" && -n "$APPLE_APP_SPECIFIC_PASSWORD" && -n "$APPLE_TEAM_ID" ]]; then
  echo "Notarization: ENABLED (Apple ID ${APPLE_ID})"
  NOTARIZE=true
else
  echo "Notarization: DISABLED — building signed but NOT notarized."
  echo "  Set APPLE_KEYCHAIN_PROFILE (or Apple API / Apple ID credentials) in .env to notarize."
fi

# ---------------- Build ----------------
if [[ "$SKIP_BUILD" == false ]]; then
  echo "Installing dependencies..."
  npm install

  echo "Building ${PRODUCT_NAME} ${VERSION} ($([[ "$NOTARIZE" == true ]] && echo 'signed + notarized' || echo 'signed'))..."
  rm -rf dist
  npx electron-builder --mac
fi

# ---------------- Locate artifact ----------------
DMG_PATH=$(ls -t "dist/${PRODUCT_NAME}-${VERSION}-"*.dmg 2>/dev/null | head -1 || true)
[[ -z "$DMG_PATH" ]] && DMG_PATH=$(ls -t dist/*.dmg 2>/dev/null | head -1 || true)
if [[ -z "$DMG_PATH" || ! -f "$DMG_PATH" ]]; then
  echo "Error: No .dmg found in dist/. Did the build succeed?"
  exit 1
fi
echo "Artifact: $DMG_PATH"

# ---------------- Verify signature ----------------
APP_PATH=$(ls -d dist/mac*/"${PRODUCT_NAME}.app" 2>/dev/null | head -1 || true)
if [[ -n "$APP_PATH" ]]; then
  echo "Verifying code signature..."
  codesign --verify --deep --strict --verbose=2 "$APP_PATH"
  if [[ "$NOTARIZE" == true ]]; then
    echo "Assessing Gatekeeper acceptance..."
    spctl --assess --type execute --verbose=2 "$APP_PATH" \
      || echo "Warning: spctl assessment failed (notarization ticket may still be propagating)."
    xcrun stapler validate "$APP_PATH" || echo "Warning: stapler validation failed."
  fi
fi

# ---------------- Publish ----------------
if gh release view "$TAG" >/dev/null 2>&1; then
  echo "Release $TAG already exists — uploading asset (clobber)..."
  gh release upload "$TAG" "$DMG_PATH" --clobber
else
  RELEASE_FLAGS=(--title "${PRODUCT_NAME} ${VERSION}" --generate-notes)
  [[ "$DRAFT" == true ]]      && RELEASE_FLAGS+=(--draft)
  [[ "$PRERELEASE" == true ]] && RELEASE_FLAGS+=(--prerelease)
  echo "Creating release $TAG..."
  gh release create "$TAG" "$DMG_PATH" "${RELEASE_FLAGS[@]}"
fi

echo ""
echo "Done! Release URL:"
gh release view "$TAG" --json url -q .url
