#!/bin/bash
# ADR-079. Render the launch template in an empty OpenTofu directory. Run
# cloud-init and its service locally without contacting the AWS account.
set -euo pipefail
module=$(cd "$(dirname "$0")" && pwd)
# Only a label on the runtime stage survives the multi-stage build.
protocol=$(awk '/^FROM / {protocol=""} /^LABEL fi[.]kumpa[.]api[.]failover=/ {protocol=$2}
  END {print protocol}' "$module/../../../apps/api/Dockerfile")
[[ "$protocol" == 'fi.kumpa.api.failover="1"' ]] || exit 1
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
mkdir bin
export PATH="$work/bin:$PATH"

# A command trace plus durable state for the parts of Docker that survive
# between polls. The API's public readiness is independent of its health.
cat > bin/fake <<'FAKE'
#!/bin/bash
set -eu
cmd=${0##*/}
echo "$cmd $*" >> "$host/trace"
case "$cmd" in
  apt-get) [[ ! -e "$host/apt-error" ]] ;;
  sleep|caddy|flock) ;;
  systemctl)
    case "$*" in
      'stop caddy') rm -f "$host/caddy" ;;
      'start caddy')
        [[ -e "$host/run/kuutti-caddy-ready" && -e "$host/address" && ! -e "$host/caddy-error" ]] || exit 1
        touch "$host/caddy" ;;
      'is-active --quiet caddy') [[ -e "$host/caddy" ]] ;;
    esac ;;
  snap) [[ "$1" != list ]] ;;
  swapon) cat "$host/swap" ;;
  aws)
    if [[ "$1" == ssm ]]; then
      [[ -f "$host/ssm" ]] || exit 1
      cat "$host/ssm"
    elif [[ "$1 $2" != 'cloudwatch put-metric-data' ]]; then
      exit 1
    fi ;;
  curl)
    [[ "${!#}" == http://127.0.0.1:3000/health ]] || exit 1
    cat "$host/readiness" ;;
  docker)
    case "$1 $2" in
      'container inspect')
        [[ -e "$host/$5.image" ]] || exit 1
        case "$4" in
          '{{.Config.Image}}') cat "$host/$5.image" ;;
          *kuutti.mode*) cat "$host/$5.mode" ;;
          *) cat "$host/$5.state" ;;
        esac ;;
      'container rm')
        rm "$host/${!#}.image" "$host/${!#}.state" "$host/${!#}.mode" ;;
      'image inspect')
        [[ "$4" == '{{index .Config.Labels "fi.kumpa.api.failover"}}' ]] || exit 1
        if [[ ! -e "$host/incompatible" ]]; then echo 1; fi ;;
      'image rm') ;;
      'exec kuutti-api')
        # Execute the real eligibility check with a local fetch stand-in.
        node -e "global.fetch = async (url, opts) => {
          if (url !== 'http://127.0.0.1:3000/health' || opts.method !== 'HEAD'
              || opts.headers['x-kuutti-probe'] !== 'live') throw Error();
          const ready = require('fs').existsSync(process.env.host + '/ready');
          return new Response(null, {status:204, headers:ready ? {'x-kuutti-election':'ready'} : {}});
        }; $5" ;;
      pull\ *)
        [[ ! -e "$host/pull-error" ]] || exit 1
        echo "${!#}" > "$host/pulled"
        if [[ -e "$host/change" ]]; then mv "$host/change" "$host/ssm"; fi ;;
      run\ *)
        [[ ! -e "$host/run-error" && ! -e "$host/$4.image" ]] || exit 1
        [[ "$(cat "$host/pulled")" == "${!#}" || "$(cat "$host/kuutti-previous.image")" == "${!#}" ]] || exit 1
        echo "${!#}" > "$host/$4.image"
        for arg in "$@"; do
          if [[ "$arg" == kuutti.mode=* ]]; then echo "${arg#*=}" > "$host/$4.mode"; fi
        done
        cat "$host/new-state" > "$host/$4.state" ;;
      start\ *|restart\ *) echo 'running starting' > "$host/$2.state" ;;
      stop\ *) echo 'exited healthy' > "$host/$2.state" ;;
      rename\ *)
        [[ ! -e "$host/$3.image" ]] || exit 1
        mv "$host/$2.image" "$host/$3.image"
        mv "$host/$2.mode" "$host/$3.mode"
        mv "$host/$2.state" "$host/$3.state" ;;
      *) exit 1 ;;
    esac ;;
  sh)
    # Never run the shared memory installer against the test machine.
    [[ "$1" == headroom.sh ]] || exit 1
    grep -Fq 'if [ 0 -gt 0 ]; then' headroom.sh
    grep -Fq 'MemAvailable' headroom.sh
    echo installed > "$host/etc/cron.d/kuutti-memory-metric"
    exit 1 ;; # first sample missed, cron is installed
esac
FAKE
chmod +x bin/fake
for command in apt-get systemctl snap swapon caddy docker sleep aws curl sh flock; do
  ln -s fake "bin/$command"
done
cat > address.sh <<'ADDRESS'
#!/bin/bash
echo kuutti-address >> "$host/trace"
[[ ! -e "$host/address-error" ]] || exit 1
touch "$host/address"
if [[ -e "$host/lost" ]]; then echo 503 > "$host/readiness"; fi
ADDRESS

fail() {
  echo "FAIL on $host: $*" >&2
  cat "$host/trace" "$host/output" >&2
  exit 1
}
has() {
  grep -Fq -- "$1" "$host/trace" || fail "missing $1"
}
absent() {
  if grep -Fq -- "$1" "$host/trace" "$host/output"; then fail "unexpected $1"; fi
}
running() {
  [[ "$(cat "$host/kuutti-api.image")" == "$1" ]] || fail "wrong image"
}
approve() {
  jq -n --arg value "$1" --argjson version "$2" --arg type "${3:-String}" \
    --arg mode "$mode" --argjson mv "$mode_version" --arg env "$env" --arg suffix "$suffix" \
    '{Parameters:[
       {Name:("/kuutti/"+$env+"/api-mode"),Type:"String",Value:$mode,Version:$mv},
       {Name:("/kuutti/"+$env+"/api-image"+$suffix),Type:$type,Value:$value,Version:$version}
    ]}' > "$host/ssm"
}
render() {
  env=$1 mode=$2 mode_version=1 slot=${4:-single} suffix=
  if [[ "$slot" != single ]]; then suffix="-$slot"; fi
  export host="$work/$env$suffix"
  mkdir -p "$host/usr/local/sbin" "$host/etc/systemd/system" "$host/etc/cron.d" "$host/etc/caddy" "$host/run"
  : > "$host/swap"
  touch "$host/ready"
  echo 503 > "$host/readiness"
  echo 'running healthy' > "$host/new-state"
  local memory="templatefile(\"$module/../compute/templates/headroom.sh.tpl\",{region=\"eu-central-1\",namespace=\"Kuutti/$env/box\",swap_mb=0})"
  local vars="{environment=\"$env\",slot=\"$slot\",region=\"eu-central-1\",log_group=\"/kuutti/$env/api\",headroom=base64gzip($memory),address_script=base64gzip(file(\"address.sh\")),caddy_hosts=\"$3\"}"
  echo "base64encode(templatefile(\"$module/templates/user_data.sh.tpl\",$vars))" |
    tofu console | jq -r . | base64 -d > "$host/boot"
  [[ -s "$host/boot" && $(wc -c < "$host/boot") -le 16384 ]] || exit 1
  sed -e "s|/var/lib/kuutti|$host/var/lib/kuutti|g" \
    -e "s|/usr/local/sbin/|$host/usr/local/sbin/|g" \
    -e "s|/run/kuutti-|$host/run/kuutti-|g" \
    -e "s|/etc/|$host/etc/|g" "$host/boot" | bash > "$host/output"
  has 'systemctl enable --now kuutti-api.timer'
  grep -qx 'OnCalendar=minutely' "$host/etc/systemd/system/kuutti-api.timer"
  grep -Fxq "ConditionPathExists=$host/run/kuutti-caddy-ready" "$host/etc/systemd/system/caddy.service.d/address.conf"
  service=$(sed -n 's/^ExecStart=//p' "$host/etc/systemd/system/kuutti-api.service")
  [[ "$service" == "$host/usr/local/sbin/kuutti-api" && -x "$service" ]] || exit 1
  if [[ "$slot" == single ]]; then
    absent 'kuutti-route.timer'
  else
    has 'systemctl enable --now kuutti-route.timer'
    grep -Fxq 'OnUnitInactiveSec=5s' "$host/etc/systemd/system/kuutti-route.timer"
    grep -Fxq "ExecStart=$service poll" "$host/etc/systemd/system/kuutti-route.service"
    grep -Fxq 'SuccessExitStatus=3' "$host/etc/systemd/system/kuutti-route.service"
  fi
}
poll_route() {
  local code=0
  : > "$host/trace"
  "$service" poll > "$host/output" 2>&1 || code=$?
  [[ "$code" == "$1" ]] || fail "route poll returned $code"
  absent 'aws ssm'
  absent 'aws cloudwatch'
  absent 'docker pull'
  absent 'docker exec'
}
tick() {
  : > "$host/trace"
  if "$service" > "$host/output" 2>&1; then
    [[ "${1:-}" != fail ]] || fail 'service should refuse startup'
  elif [[ "${1:-}" != fail ]]; then
    fail 'service failed'
  fi
}

repo=ghcr.io/kuutti-ry/kuutti-api
first="$repo@sha256:$(printf '%064d' 1)"
next="$repo@sha256:$(printf '%064d' 2)"
render prod on "api.example.org, origin.api.example.org"
approve "$first" 1
touch "$host/apt-error"
tick fail
absent 'docker run'
rm "$host/apt-error"
echo /swapfile > "$host/swap"
tick fail
has 'snap install aws-cli --classic'
has 'docker.io cron unattended-upgrades curl jq caddy'
has 'systemctl disable --now caddy'
has 'caddy validate'
config="$host/etc/caddy/Caddyfile"
grep -Fxq 'api.example.org, origin.api.example.org {' "$config"
grep -Fq 'admin off' "$config"
grep -Fq 'exclude http.log.access http.log.error' "$config"
grep -Fq 'dir https://acme-v02.api.letsencrypt.org/directory' "$config"
grep -Fq 'disable_tlsalpn_challenge' "$config"
grep -Fq 'reverse_proxy 127.0.0.1:3000' "$config"
if grep -Eq 'dokploy|trusted_proxies|disable_http_challenge|header_up' "$config"; then fail 'unsafe proxy configuration'; fi
has 'sh headroom.sh'
absent 'docker run'
: > "$host/swap"

# The first poll with no usable approval must leave a fresh host idle.
for bad in "$repo:main" "${first:0:${#first}-1}" "${first}0" "${first/ghcr.io/ghcrXio}" \
  "${first/kuutti-ry/other}" "$first"$'\n' 'invalid-private-value'; do
  approve "$bad" 1
  tick
  absent 'docker pull'
  absent 'invalid-private-value'
  absent 'MetricName=ApiCurrent'
done
approve "$first" 1 SecureString
tick
absent 'docker pull'
absent '--with-decryption'

approve "$first" 1
touch "$host/incompatible"
tick
has "docker image inspect --format {{index .Config.Labels \"fi.kumpa.api.failover\"}} $first"
absent 'docker run'
absent 'MetricName=ApiCurrent'
rm "$host/incompatible"
tick
absent 'apt-get'
has '--names /kuutti/prod/api-image /kuutti/prod/api-mode'
has "docker pull --platform linux/arm64 $first"
has '--restart unless-stopped'
has '--pull never --publish 127.0.0.1:3000:3000'
has '--log-driver awslogs'
has 'awslogs-group=/kuutti/prod/api'
has 'tag=api-{{.ID}}'
has 'APP_ENV=production --env NODE_ENV=production --env API_FAILOVER=on'
absent 'API_TARGET_IP'
has '--namespace Kuutti/prod/box'
has 'MetricName=ApiLive,Unit=Count,Value=1'
has 'MetricName=ApiActive,Unit=Count,Value=0'
has "MetricName=ApiCurrent,Unit=Count,Value=1,Dimensions=[{Name=Image,Value=${first##*:}}]"
absent 'Name=Slot'
absent 'kuutti-address'
absent 'systemctl start caddy'
running "$first"
tick
absent 'docker restart'
absent 'docker pull'
rm "$host/ready"
echo 200 > "$host/readiness"
tick
has 'MetricName=ApiLive,Unit=Count,Value=0'
absent 'MetricName=ApiCurrent'
absent 'docker restart'
absent 'kuutti-address'
touch "$host/ready"
touch "$host/address-error"
tick
has 'kuutti-address'
absent 'systemctl start caddy'
has 'MetricName=ApiActive,Unit=Count,Value=0'
rm "$host/address-error"
touch "$host/caddy-error"
tick
has 'systemctl start caddy'
has 'MetricName=ApiActive,Unit=Count,Value=0'
rm "$host/caddy-error"
tick
has 'kuutti-address'
has 'systemctl start caddy'
has 'MetricName=ApiActive,Unit=Count,Value=1'
tick
has 'kuutti-address'
absent 'docker restart'
rm "$host/ssm"
tick
running "$first"
has 'MetricName=ApiActive,Unit=Count,Value=1'
absent 'MetricName=ApiCurrent'
absent 'docker stop'
absent 'kuutti-address'
absent 'systemctl stop caddy'
echo 'running unhealthy' > "$host/kuutti-api.state"
tick
has 'docker restart kuutti-api'
has 'MetricName=ApiLive,Unit=Count,Value=0'
absent 'MetricName=ApiCurrent'
tick
absent 'docker restart'
echo 'running healthy' > "$host/kuutti-api.state"

# A failed pull, legacy image or rollback mid-pull leaves the old one up.
approve "$next" 2
touch "$host/pull-error"
tick
absent 'docker stop'
absent 'MetricName=ApiCurrent'
rm "$host/pull-error"
touch "$host/incompatible"
tick
absent 'docker stop'
absent 'docker run'
absent 'MetricName=ApiCurrent'
rm "$host/incompatible"
approve "$first" 3
mv "$host/ssm" "$host/change"
approve "$next" 2
tick
absent 'docker stop'
running "$first"

# Recover from a failed launch and from never reaching healthy. A failed
# version must not bounce the working service again on the next poll.
for failure in run health; do
  if [[ "$failure" == run ]]; then
    approve "$next" 4
    touch "$host/run-error"
  else
    approve "$next" 5
    echo 'running unhealthy' > "$host/new-state"
  fi
  tick
  has 'docker start kuutti-api'
  absent 'MetricName=ApiCurrent'
  running "$first"
  echo 'running healthy' > "$host/kuutti-api.state"
  if [[ "$failure" == run ]]; then rm "$host/run-error"; fi
  tick
  absent 'docker stop'
done
approve "$next" 6
echo 'running healthy' > "$host/new-state"
tick
running "$next"
has 'docker container rm kuutti-previous'
has "Name=Image,Value=${next##*:}"
absent 'docker restart'

# The timer was interrupted after stopping the API, before launching its
# successor. Neither the registry nor SSM is needed to bring it back.
docker stop kuutti-api
docker rename kuutti-api kuutti-previous
rm "$host/ssm"
tick
running "$next"
has 'docker start kuutti-api'
absent 'docker pull'

render staging standby "api.staging.example.org"
approve "$next" 1
echo 200 > "$host/readiness"
tick
has '--names /kuutti/staging/api-image /kuutti/staging/api-mode'
has 'APP_ENV=staging --env NODE_ENV=production --env API_FAILOVER=standby'
absent 'systemctl start caddy'
absent 'kuutti-address'
has '--namespace Kuutti/staging/box'
has 'MetricName=ApiLive,Unit=Count,Value=1'
has 'MetricName=ApiActive,Unit=Count,Value=0'

# The planned cutover does not depend on GHCR or an ASG refresh.
mode=invalid-private-value
approve "$next" 1
tick
absent 'invalid-private-value'
absent 'docker stop'
absent 'MetricName=ApiCurrent'
mode=on mode_version=2
approve "$next" 1
touch "$host/pull-error"
tick
has 'docker stop kuutti-api'
has 'API_FAILOVER=on'
has 'kuutti-address'
has 'systemctl start caddy'
has "Name=Image,Value=${next##*:}"
absent 'docker image rm'
absent 'docker pull'
tick
absent 'docker stop'
mode=standby mode_version=3
approve "$next" 1
tick
has 'API_FAILOVER=standby'
has 'systemctl stop caddy'
absent 'kuutti-address'
absent 'systemctl start caddy'
[[ ! -e "$host/run/kuutti-caddy-ready" && ! -e "$host/caddy" ]] || fail 'proxy survived demotion'

mv "$host" "$work/rehearsed"
render staging standby "api.staging.example.org, dokploy.staging.example.org"
tick fail
absent 'apt-get'
absent 'docker run'
absent 'systemctl start caddy'

# In a warm pair, a contender is live before it wins the lock. Only the
# winner may take the address or request a certificate. No SSM or metrics
# calls between the minute ticks, including during handover.
for peer in a b; do
  render prod on "api.example.org, origin.api.example.org" "$peer"
  echo 200 > "$host/readiness"
  poll_route 3
  absent 'kuutti-address'
  echo 503 > "$host/readiness"
  approve "$first" 1
  tick
  has "--names /kuutti/prod/api-image-$peer /kuutti/prod/api-mode"
  has "tag=api-$peer-{{.ID}}"
  has "MetricName=ApiLive,Unit=Count,Value=1,Dimensions=[{Name=Slot,Value=$peer}]"
  has "MetricName=ApiActive,Unit=Count,Value=0,Dimensions=[{Name=Slot,Value=$peer}]"
  has "MetricName=ApiCurrent,Unit=Count,Value=1,Dimensions=[{Name=Slot,Value=$peer},{Name=Image,Value=${first##*:}}]"
  absent 'kuutti-address'
  absent 'systemctl start caddy'
  poll_route 3
  absent 'kuutti-address'
  absent 'systemctl start caddy'

  # Leadership lost while EC2 was associating the address.
  touch "$host/lost"
  echo 200 > "$host/readiness"
  poll_route 3
  has 'kuutti-address'
  absent 'systemctl start caddy'
  rm "$host/lost"
  echo 200 > "$host/readiness"
  poll_route 0
  has 'kuutti-address'
  has 'systemctl start caddy'
  tick
  [[ "$(grep -c 'aws ssm get-parameters' "$host/trace")" == 1 ]] || fail 'extra SSM poll'
  has "MetricName=ApiActive,Unit=Count,Value=1,Dimensions=[{Name=Slot,Value=$peer}]"
  echo 503 > "$host/readiness"
  poll_route 3
  has 'systemctl stop caddy'
  absent 'kuutti-address'
  [[ ! -e "$host/run/kuutti-caddy-ready" && ! -e "$host/caddy" ]] || fail 'old leader still serves'

  mode=standby mode_version=2
  approve "$first" 1
  tick
  echo 200 > "$host/readiness"
  poll_route 3
  absent 'kuutti-address'
  absent 'systemctl start caddy'
done
echo 'Single and warm API startup, deployment, handover and metrics passed.'
