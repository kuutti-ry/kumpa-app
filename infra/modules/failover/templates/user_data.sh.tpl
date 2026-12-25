#!/bin/bash
# ADR-079, #741. cloud-init runs once. A systemd timer retries even an
# interrupted first boot and never overlaps two polls on the same host.
set -euo pipefail
install -d -m 0700 /var/lib/kuutti
echo '${headroom}' | base64 -d | gunzip > /var/lib/kuutti/headroom.sh
echo '${address_script}' | base64 -d | gunzip > /usr/local/sbin/kuutti-address
chmod 0700 /usr/local/sbin/kuutti-address
# Block the package's first start and every reboot until the address is
# ours. No ACME requests or default site while preparing a replacement.
install -d /etc/systemd/system/caddy.service.d
cat > /etc/systemd/system/caddy.service.d/address.conf <<'UNIT'
[Unit]
ConditionPathExists=/run/kuutti-caddy-ready
UNIT
cat > /usr/local/sbin/kuutti-api <<'API'
#!/bin/bash
set -euo pipefail
export PATH="$PATH:/snap/bin" AWS_MAX_ATTEMPTS=2 AWS_PAGER=
cd /var/lib/kuutti
environment='${environment}'
slot='${slot}'
region='${region}'
log_group=$(echo '${base64encode(log_group)}' | base64 -d)
case "$environment" in
  prod) app_env=production ;;
  staging) app_env=staging ;;
  *) exit 1 ;;
esac
case "$slot" in
  single) suffix= dims= image_dims= ;;
  a|b)
    suffix="-$slot"
    dims=",Dimensions=[{Name=Slot,Value=$slot}]"
    image_dims="{Name=Slot,Value=$slot}," ;;
  *) exit 1 ;;
esac

ready() {
  local code
  code=$(curl --noproxy '*' -s --max-time 3 -o /dev/null -w '%%{http_code}' http://127.0.0.1:3000/health) &&
    [[ "$code" == 200 ]]
}

# The short timer uses only local readiness and IMDS unless the address
# needs moving. Serialise it with mode changes. Recheck leadership after
# the EC2 call, before Caddy can request a certificate.
route() (
  exec 9>/run/kuutti-route.lock
  flock -w 30 9 || exit 1
  case "$1" in
    on) touch /run/kuutti-route-on || exit 1 ;;
    standby) rm -f /run/kuutti-route-on || exit 1 ;;
    poll) [[ -e /run/kuutti-route-on ]] || exit 3 ;;
  esac
  if [[ "$1" != standby ]] && ready; then
    /usr/local/sbin/kuutti-address || exit 1
    if ready; then
      touch /run/kuutti-caddy-ready || exit 1
      systemctl start caddy && systemctl is-active --quiet caddy || exit 1
      exit 0
    fi
  fi
  if [[ "$1" == standby || ( "$slot" != single && -e /run/kuutti-caddy-ready ) ]]; then
    rm -f /run/kuutti-caddy-ready || exit 1
    systemctl stop caddy || exit 1
  fi
  [[ "$1" == standby ]] || exit 3
)
if [[ "$#" == 1 ]]; then route poll; exit 0; fi

if [[ ! -e installed ]]; then
  hosts=$(echo '${base64encode(caddy_hosts)}' | base64 -d)
  host_pattern='(origin[.])?api[.]([a-z0-9-]+[.])+[a-z]+'
  pattern="^$host_pattern(, $host_pattern)*$"
  [[ "$hosts" =~ $pattern ]] || { echo "Invalid API hosts" >&2; exit 1; }
  export DEBIAN_FRONTEND=noninteractive
  apt-get -o Acquire::Retries=3 update -q
  apt-get -o Acquire::Retries=3 -o DPkg::Lock::Timeout=120 install -y -q \
    docker.io cron unattended-upgrades curl jq caddy
  systemctl enable --now docker cron unattended-upgrades
  systemctl disable --now caddy
  # Caddy forwards the original Host and WebSocket upgrade. Its default
  # proxy trusts only the connecting peer for X-Forwarded-For. No access
  # log, and keep failed requests out of the system journal as well.
  cat > /etc/caddy/Caddyfile <<CADDY
{
  admin off
  log {
    exclude http.log.access http.log.error
  }
}
$hosts {
  tls {
    issuer acme {
      dir https://acme-v02.api.letsencrypt.org/directory
      disable_tlsalpn_challenge
    }
  }
  reverse_proxy 127.0.0.1:3000 {
    transport http {
      keepalive 60s
    }
  }
}
CADDY
  caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
  snap wait system seed.loaded
  snap list aws-cli >/dev/null 2>&1 || snap install aws-cli --classic
  # A missed first memory sample is retried by the installed cron job.
  sh headroom.sh || test -s /etc/cron.d/kuutti-memory-metric
  touch installed
fi

if [[ "$environment" == prod ]]; then
  swap=$(swapon --noheadings --show=NAME)
  [[ -z "$swap" ]] || { echo "Refusing to start with swap" >&2; exit 1; }
fi
systemctl start docker
name=kuutti-api
previous=kuutti-previous

# No decryption, shell evaluation, unvalidated output or tag fallback.
# Keep both versions so the same failed deployment is tried only once.
# The workflow can retry the identical digest with a new version.
approval() {
  local image_key="/kuutti/$environment/api-image$suffix" mode_key="/kuutti/$environment/api-mode"
  aws ssm get-parameters --region "$region" --names "$image_key" "$mode_key" \
    --cli-connect-timeout 3 --cli-read-timeout 5 --output json 2>/dev/null |
    jq -er --arg image "$image_key" --arg mode "$mode_key" '
      def param($key): [.Parameters[] | select(.Name == $key and .Type == "String" and (.Version | type == "number"))]
        | select(length == 1) | .[0];
      param($image) as $i | param($mode) as $m
      | select($i.Value | test("\\Aghcr[.]io/kuutti-ry/kuutti-api@sha256:[0-9a-f]{64}\\z"))
      | select($m.Value == "on" or $m.Value == "standby")
      | [$i.Value, $m.Value, $i.Version, $m.Version] | @tsv' 2>/dev/null
}

image() {
  docker container inspect --format '{{.Config.Image}}' "$1" 2>/dev/null || true
}

running_mode() {
  docker container inspect --format '{{index .Config.Labels "kuutti.mode"}}' "$name"
}

# An approved older image can still lack the election protocol. Never
# start it, even in preparation, where it would ignore standby mode.
compatible() {
  local protocol
  if protocol=$(docker image inspect --format '{{index .Config.Labels "fi.kumpa.api.failover"}}' "$1") &&
     [[ "$protocol" == 1 ]]; then return 0; fi
  echo "Image does not support API failover" >&2
  return 1
}

# The image checks HEAD from loopback. A standby or a database failover
# makes GET return 503 and must never trigger this recovery path.
state() {
  docker container inspect --format '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$name" 2>/dev/null || true
}

launch() {
  docker run --detach --name "$name" --restart unless-stopped --stop-timeout 15 \
    --platform linux/arm64 --pull never --publish 127.0.0.1:3000:3000 --label "kuutti.mode=$mode" \
    --read-only --tmpfs /tmp:rw,noexec,nosuid,nodev,size=64m \
    --cap-drop ALL --security-opt no-new-privileges --ulimit core=0:0 \
    --log-driver awslogs --log-opt "awslogs-region=$region" --log-opt "awslogs-group=$log_group" \
    --log-opt awslogs-create-group=false --log-opt "tag=api$suffix-{{.ID}}" \
    --log-opt mode=non-blocking --log-opt max-buffer-size=4m \
    --env "APP_ENV=$app_env" --env NODE_ENV=production --env "API_FAILOVER=$mode" \
    --env "AWS_REGION=$region" "$1"
}

# Only the container's own loopback probe can see the election marker.
# A missing marker blocks handover without restarting on database loss.
eligible() {
  docker exec "$name" node -e "fetch('http://127.0.0.1:3000/health', {
    method:'HEAD', headers:{'x-kuutti-probe':'live'}, redirect:'error', signal:AbortSignal.timeout(3000)
  }).then(r => process.exit(r.status === 204 && r.headers.get('x-kuutti-election') === 'ready' ? 0 : 1))
    .catch(() => process.exit(1))"
}

# Preserve the stopped container until the new one passes its own check.
# On interruption the next tick either completes the switch or restores
# the last working container without needing the registry or SSM.
finish_change() {
  local old
  old=$(image "$previous")
  [[ -n "$old" ]] || return 0
  if [[ "$(state)" == 'running healthy' ]]; then
    docker container rm "$previous"
    if [[ "$old" != "$(image "$name")" ]]; then
      docker image rm "$old" || echo "Old image still in use" >&2
    fi
  else
    echo "API startup failed, restoring previous container" >&2
    if [[ -n "$(image "$name")" ]]; then docker container rm -f "$name"; fi
    docker rename "$previous" "$name"
    docker start "$name"
  fi
}

finish_change
case "$(state)" in
  'running unhealthy') docker restart "$name" ;;
  exited*|created*) docker start "$name" || echo "API failed to start" >&2 ;;
esac

current=$(image "$name")
if ! approved=$(approval); then
  echo "No valid API image approval available" >&2
  approved=
fi
read -r desired mode _ <<< "$approved"
if [[ "$mode" == standby ]]; then route standby; fi
if [[ -n "$desired" && ( "$current" != "$desired" || "$(running_mode)" != "$mode" ) ]] &&
   [[ -z "$current" || ! -e attempted || "$approved" != "$(cat attempted)" ]]; then
  # Pull before disturbing the running service. The workflow may have
  # rolled back while the pull was in flight. Check again before stopping.
  if { [[ "$current" == "$desired" ]] || docker pull --platform linux/arm64 "$desired"; } &&
     compatible "$desired" && confirmed=$(approval) && [[ "$confirmed" == "$approved" ]]; then
    if [[ -n "$current" ]]; then
      docker stop "$name"
      docker rename "$name" "$previous"
      echo "$approved" > attempted
    fi
    if launch "$desired"; then
      for _ in {1..30}; do
        if [[ "$(state)" == 'running healthy' ]] && eligible; then break; fi
        sleep 3
      done
    fi
    finish_change
  fi
  # A newer mode or rollback can arrive during the pull or warm-up.
  if ! confirmed=$(approval) || [[ "$confirmed" != "$approved" ]]; then
    desired= mode=
  fi
fi

live=0
active=0
if [[ "$(state)" == 'running healthy' ]] && eligible; then
  live=1
  if [[ "$(running_mode)" == on ]]; then
    if [[ "$mode" == on ]] && route on; then
      active=1
    elif [[ -z "$mode" ]] && ready && systemctl is-active --quiet caddy; then
      active=1
    fi
  fi
fi
metrics=(
  "MetricName=ApiLive,Unit=Count,Value=$live$dims"
  "MetricName=ApiActive,Unit=Count,Value=$active$dims"
)
if [[ "$live" == 1 && -n "$desired" && "$(image "$name")" == "$desired" && "$(running_mode)" == "$mode" ]]; then
  digest=$${desired##*:}
  metrics+=("MetricName=ApiCurrent,Unit=Count,Value=1,Dimensions=[$image_dims{Name=Image,Value=$digest}]")
fi
aws cloudwatch put-metric-data --region "$region" --namespace "Kuutti/$environment/box" \
  --cli-connect-timeout 3 --cli-read-timeout 5 --metric-data "$${metrics[@]}"
API
chmod 0755 /usr/local/sbin/kuutti-api
cat > /etc/systemd/system/kuutti-api.service <<'SERVICE'
[Unit]
Description=Install and supervise the Kuutti API
After=network-online.target
Wants=network-online.target
[Service]
Type=oneshot
TimeoutStartSec=10min
ExecStart=/usr/local/sbin/kuutti-api
SERVICE
cat > /etc/systemd/system/kuutti-api.timer <<'TIMER'
[Unit]
Description=Check the Kuutti API every minute
[Timer]
OnBootSec=1s
OnCalendar=minutely
AccuracySec=1s
[Install]
WantedBy=timers.target
TIMER
%{ if slot != "single" ~}
cat > /etc/systemd/system/kuutti-route.service <<'SERVICE'
[Unit]
Description=Check API leadership for the Elastic IP
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/kuutti-api poll
SuccessExitStatus=3
TimeoutStartSec=60
SERVICE
cat > /etc/systemd/system/kuutti-route.timer <<'TIMER'
[Unit]
Description=Follow the API leader
[Timer]
OnBootSec=5s
OnUnitInactiveSec=5s
AccuracySec=1s
[Install]
WantedBy=timers.target
TIMER
%{ endif ~}
systemctl daemon-reload
systemctl enable --now kuutti-api.timer
%{ if slot != "single" ~}
systemctl enable --now kuutti-route.timer
%{ endif ~}
