#!/bin/bash
# Runs inside the container of `npm run pr:check -- linux` (see ../linux.ts): reads the working tree
# as a tar stream from stdin and runs the steps named as arguments, as ci.yml and integration.yml do
# on ubuntu-latest. The lines "::pr-check <step> <ok|failed> <seconds>" tell the host the results.
#
# /home/runner is in memory and starts empty, as on a GitHub runner. /downloads (what later runs need
# again) and /reports are folders of the host.
set -u

work=/home/runner/work
mkdir -p "$work" && cd "$work" && tar -xf - || exit 1

# The copy that holds VS Code, the Roslyn server and netcoredbg is taken over at the start and saved
# at the end if it was not there yet.
storage=.vscode-test/user-data/User/globalStorage
mkdir -p "$(dirname "$storage")"
[ -d /downloads/vscode ] && cp -R /downloads/vscode/. .vscode-test/
[ -d /downloads/globalStorage ] && cp -R /downloads/globalStorage "$storage"
save() {
  local target=/downloads/$1
  shift
  rm -rf "$target.new" && mkdir -p "$target.new" && cp -R "$@" "$target.new/" && rm -rf "$target" && mv "$target.new" "$target"
}
export npm_config_cache=/downloads/npm npm_config_update_notifier=false

# The tests take fewer windows at a time and start Electron without its sandbox when CI is set.
export CI=true

failed=0
step() {
  local name=$1 began=$SECONDS state=ok
  shift
  echo "── $name: $*"
  "$@" </dev/null || { state=failed; failed=1; }
  echo "::pr-check $name $state $((SECONDS - began))"
}

step install npm ci --prefer-offline --no-audit --no-fund
[ "$failed" = 0 ] || exit 1

ui_args=()
[ -n "${CSE_PR_UI_FILTER:-}" ] && ui_args=("$CSE_PR_UI_FILTER")
display=(xvfb-run -a -s "-screen 0 1600x1800x24")
for name in "$@"; do
  case $name in
    # Without CI the Error List's performance test is skipped: it needs a Chrome, which the image leaves
    # out for its size, and the unit tests on the host run it where there is one.
    unit) step unit env -u CI npm test ;;
    integration)
      step integration env CSE_IT_SKIP_BROWSER="the image has no Chrome" npm run test:integration
      cp -R .vscode-test/logs /reports/integration-logs
      ;;
    ui)
      step ui "${display[@]}" npm run test:ui -- "${ui_args[@]}"
      cp -R .vscode-test/ui/logs /reports/ui-logs
      [ -d .vscode-test/ui/failures ] && cp -R .vscode-test/ui/failures /reports/ui-failures
      ;;
    vsix) step vsix "${display[@]}" npm run test:ui -- --vsix ;;
    *) echo "unknown step $name"; exit 2 ;;
  esac
done

# A folder's name holds the version, so another list of names means something new was downloaded.
names() { find "$@" -mindepth 1 -maxdepth 4 -type d 2>/dev/null | sed "s|^$1/||" | sort; }
editors=$(compgen -G ".vscode-test/vscode-*")
[ -n "$editors" ] && [ "$(ls /downloads/vscode 2>/dev/null)" != "$(ls -d $editors | xargs -n1 basename)" ] && save vscode $editors
[ -d "$storage" ] && [ "$(names "$storage")" != "$(names /downloads/globalStorage)" ] && save globalStorage "$storage"/.
echo "── disk of the working copy: $(df -h --output=used /home/runner | tail -1 | tr -d ' '), Docker's disk: $(df -h --output=avail / | tail -1 | tr -d ' ') free"
exit $failed
