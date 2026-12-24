#!/bin/sh
# Runs the CDP client against the Chrome sidecar of docker/compose.browser.yaml. Needs Docker.
set -eu
cd "$(dirname "$0")/../../.."
project=cdp-sidecar-test
signal=$(mktemp -d)
failed=0

compose() {
    docker compose -p "$project" --project-directory . \
        -f docker/compose.browser.yaml -f packages/cdp/sidecar/compose.test.yaml "$@"
}

clean() {
    docker rm -f cdp-holder >/dev/null 2>&1 || true
    compose --profile client down -v --remove-orphans >/dev/null 2>&1 || true
    rm -rf "$signal"
}
trap clean EXIT INT TERM

# Runs the tests whose name contains $1 in a client container, with more arguments for `compose run`.
client() {
    filter=$1
    shift
    compose run --rm -T --use-aliases "$@" client blood test packages/cdp -k "$filter" --show-output 2>&1
}

left() {
    client "sidecar: count" -e CDP_COUNT=1 | grep -o 'left: .*'
}

# Starts a client that opens a page and waits. Returns when the page is open.
hold() {
    rm -f "$signal/ready"
    compose run -d --use-aliases --name cdp-holder -v "$signal:/signal" -e CDP_HOLD="$1" \
        -e CDP_SIGNAL=/signal/ready client blood test packages/cdp -k "$2" --show-output >/dev/null 2>&1
    for _ in $(seq 1 600); do
        [ -f "$signal/ready" ] && return
        sleep 0.2
    done
    echo "the holding client never opened its page"
    docker logs cdp-holder
    exit 1
}

# Whether the container of service $1 can open the address $2.
opens() {
    compose exec -T "$1" socat -u OPEN:/dev/null "TCP4:$2,connect-timeout=3" >/dev/null 2>&1
}

docker build -q --target toolchain -t itsmine-toolchain . >/dev/null
compose --profile client build -q
compose up -d chrome chrome-gate itsmine >/dev/null 2>&1

echo "== published ports (must be none)"
compose ps -q | xargs docker inspect --format '{{.Name}} {{json .HostConfig.PortBindings}}'

echo "== Chrome and the name of a service in the Host header"
sleep 2
compose run --rm -T client sh -c '
    curl -sS http://chrome-gate:9222/json/version; echo
    curl -sS "http://$(getent ahostsv4 chrome-gate | head -n 1 | cut -d" " -f1):9222/json/version" | grep webSocketDebuggerUrl' 2>&1

echo "== the browser cannot open the app at its container address"
opens chrome-gate chrome:9222 || { echo "FAIL: the gate cannot reach chrome"; exit 1; }
# A failure here does not stop the other checks. OrbStack does not keep bridge networks apart.
for address in itsmine $(docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' "$(compose ps -q itsmine)"); do
    if opens chrome "$address:8765"; then
        echo "FAIL: chrome opened $address:8765"
        failed=1
    else
        echo "chrome cannot open $address:8765"
    fi
done
docker network connect "${project}_default" "$(compose ps -q chrome)"
opens chrome itsmine:8765 && echo "control: on a shared network, chrome opens itsmine:8765"
docker network disconnect "${project}_default" "$(compose ps -q chrome)"

echo "== scenarios through the gate"
client "sidecar: the scenarios" | grep -E 'scenario |passed='

echo "== a client that is killed"
left
hold isolated "sidecar: hold"
echo "while it runs: $(left)"
docker kill cdp-holder >/dev/null
docker rm cdp-holder >/dev/null
sleep 2
echo "after the kill: $(left)"

echo "== a killed client with a page in the default context"
hold default-context "sidecar: hold"
docker kill cdp-holder >/dev/null
docker rm cdp-holder >/dev/null
sleep 2
echo "after the kill: $(left)"

echo "== a restart of the browser"
hold restart "sidecar: a restart"
compose restart chrome >/dev/null 2>&1
status=$(docker wait cdp-holder)
docker logs cdp-holder 2>&1 | grep -E 'during the restart|connected after|passed='
docker rm cdp-holder >/dev/null
[ "$status" = 0 ]
echo "after the restart: $(left)"

echo "== a client that vanishes without closing the connection"
hold isolated "sidecar: hold"
# Let the last events arrive, so that the connection is idle.
sleep 5
for network in browser-access browser; do
    docker network disconnect "${project}_$network" cdp-holder
done
docker kill cdp-holder >/dev/null
docker rm cdp-holder >/dev/null
sleep 5
echo "after 5 s: $(left)"
sleep 75
echo "after 80 s of keepalive: $(left)"

exit $failed
