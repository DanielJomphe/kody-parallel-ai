#!/bin/sh
# Proposes local main's HEAD for publish. Kody refuses pushes to a locked package's main, so this runs the checks on a
# clean export, pushes the commit to publish/<sha12>, and opens a merge request that the owner merges on the website.
# Exit 0 prints merge_request=<link> and then status=pass, last. Any failure prints status=fail and reason=<step> and
# exits 1, with no link. A rerun on the same commit reuses its branch and its open merge request.
set -eu
PACKAGE_ID=0e6cc957-4348-47de-abb8-6771d73be266
REMOTE=https://kody.codes/@danj/parallel.git
KODY="npx --yes @kodycodes/cli@latest"
# Every nonzero exit, including one set -e or a signal causes, ends with status=fail and reason=$step.
step=setup
work=
# A failed cleanup only warns: it leaves the verdict and the exit code as they were.
trap 'rc=$?; trap "" HUP INT TERM; [ -z "$work" ] || rm -rf "$work" || echo "push-main: could not remove $work" >&2; [ "$rc" -eq 0 ] || printf "status=fail\nreason=%s\n" "$step"' EXIT
trap 'step=interrupted; exit 130' HUP INT TERM
fail() {
	step=$1
	exit 1
}
cd "$(git rev-parse --show-toplevel)"
[ "$(git symbolic-ref --short -q HEAD)" = main ] || { echo "push-main: check out main first" >&2; fail branch; }
commit=$(git rev-parse HEAD)
git fetch -q "$REMOTE" main || fail fetch
base=$(git rev-parse FETCH_HEAD)
[ "$base" != "$commit" ] || { echo "push-main: Kody main is already $commit; nothing to merge" >&2; fail no-change; }
git merge-base --is-ancestor "$base" "$commit" || { echo "push-main: Kody main $base is not an ancestor of $commit; fetch it from $REMOTE and merge it into main first" >&2; fail base; }
work=$(mktemp -d "${TMPDIR:-/tmp}/push-main.XXXXXX") || fail export
{ mkdir "$work/tree" && git archive -o "$work/tree.tar" "$commit" && tar -x -f "$work/tree.tar" -C "$work/tree"; } || fail export
name=$(cd "$work/tree" && node -p 'require("./package.json").name') || fail export
check() {
	reason=$1
	shift
	(cd "$work/tree" && "$@") || fail "$reason"
}
check install npm ci --ignore-scripts --no-audit --no-fund
check tests npm test
check typecheck npm run --if-present typecheck
check dev-check $KODY dev check --target mock
check mock-check node scripts/mock-check.mjs
branch="publish/$(printf %.12s "$commit")"
git push -q "$REMOTE" "$commit:refs/heads/$branch" || fail push
subject=$(git log -1 --format=%s "$commit")
$KODY package mr list "$PACKAGE_ID" --json > "$work/list" 2>"$work/err" || { cat "$work/err" >&2; fail mr-list; }
id=$(node -e '
const [file, branch, commit] = process.argv.slice(1)
const open = JSON.parse(require("node:fs").readFileSync(file, "utf8")).find((r) => r.status === "open" && r.branch === branch)
if (open && open.headCommit !== commit) {
	console.error(`push-main: open merge request ${open.id} on ${branch} is at ${open.headCommit}, not ${commit}`)
	process.exit(1)
}
console.log(open ? open.id : "")
' "$work/list" "$branch" "$commit") || fail mr-list
if [ -z "$id" ]; then
	$KODY package mr open "$PACKAGE_ID" --branch "$branch" --title "$subject" --json > "$work/open" 2>"$work/err" || { cat "$work/err" >&2; fail mr-open; }
	id=$(node -e '
const [file, branch, commit] = process.argv.slice(1)
const r = JSON.parse(require("node:fs").readFileSync(file, "utf8"))
if (r.status !== "open" || r.branch !== branch || r.headCommit !== commit || typeof r.id !== "string") process.exit(1)
console.log(r.id)
' "$work/open" "$branch" "$commit") || { echo "push-main: Kody's answer to mr open does not name an open request for $branch at $commit" >&2; fail mr-open; }
fi
# No signal can turn the lines below into a failure: the link and status=pass go out together.
trap "" HUP INT TERM
echo "push-main: checks passed for $commit; the owner merges it on the website"
echo "merge_request=https://kody.codes/$name/merge-requests/$id"
echo status=pass
