#!/usr/bin/env bash
# MoeHub 服务器探针：采集本机指标并上报到站点。
#
# 一条命令装好（会生成 systemd 服务，开机自启）：
#   curl -fsSL https://你的站点/monitor/agent.sh | sudo bash -s -- --url https://你的站点 --token 密钥
#
# 只跑一次（调试用）：
#   bash agent.sh --url https://你的站点 --token 密钥 --once
# 可选 --interval 60..120（秒），减少免费 D1 写入。
set -euo pipefail
export LC_ALL=C

URL=""
TOKEN=""
INTERVAL=60
ONCE=0

while [ $# -gt 0 ]; do
  case "$1" in
    --url) URL="$2"; shift 2 ;;
    --token) TOKEN="$2"; shift 2 ;;
    --interval) INTERVAL="${2:-}"; [ $# -ge 2 ] || { echo '缺少 interval' >&2; exit 1; }; shift 2 ;;
    --once) ONCE=1; shift ;;
    *) echo "未知参数：$1"; exit 1 ;;
  esac
done

[ -n "$URL" ] && [ -n "$TOKEN" ] || {
  echo "用法：agent.sh --url https://站点 --token 密钥 [--interval 60..120] [--once]"
  exit 1
}
URL="${URL%/}"
[[ "$INTERVAL" =~ ^[0-9]{2,3}$ ]] || { echo "interval 必须是 60–120 的整数秒" >&2; exit 1; }
INTERVAL=$((10#$INTERVAL))
[ "$INTERVAL" -ge 60 ] && [ "$INTERVAL" -le 120 ] || { echo "interval 必须是 60–120 的整数秒" >&2; exit 1; }

# ---------- 采集 ----------

# CPU：读两次 /proc/stat 求差，间隔 1 秒
cpu_usage() {
  local a b
  a=$(awk '/^cpu /{print $2,$3,$4,$5,$6,$7,$8}' /proc/stat)
  sleep 1
  b=$(awk '/^cpu /{print $2,$3,$4,$5,$6,$7,$8}' /proc/stat)
  awk -v a="$a" -v b="$b" 'BEGIN {
    n = split(a, A, " "); split(b, B, " ");
    idle = (B[4] - A[4]) + (B[5] - A[5]);
    total = 0;
    for (i = 1; i <= n; i++) total += (B[i] - A[i]);
    if (total <= 0) print 0; else printf "%.2f", (1 - idle / total) * 100
  }'
}

# 内存和交换分区，单位字节
mem_info() {
  awk '
    /^MemTotal:/     { total = $2 * 1024 }
    /^MemAvailable:/ { avail = $2 * 1024 }
    /^SwapTotal:/    { stotal = $2 * 1024 }
    /^SwapFree:/     { sfree = $2 * 1024 }
    END { printf "%.0f %.0f %.0f %.0f", total - avail, total, stotal - sfree, stotal }
  ' /proc/meminfo
}

# 根分区用量
disk_info() {
  df -B1 / | awk 'NR==2 { printf "%.0f %.0f", $3, $2 }'
}

# 选一块非回环网卡，取其累计收发字节
net_total() {
  awk 'NR>2 {
    gsub(":", "", $1);
    if ($1 == "lo") next;
    print $2, $10;
    exit
  }' /proc/net/dev
}

# 网络速率：两次采样求差，间隔 1 秒
net_rate() {
  local a b
  a=$(net_total); sleep 1; b=$(net_total)
  awk -v a="$a" -v b="$b" 'BEGIN {
    split(a, A, " "); split(b, B, " ");
    in_ = B[1] - A[1]; out = B[2] - A[2];
    printf "%.0f %.0f", (in_ < 0 ? 0 : in_), (out < 0 ? 0 : out)
  }'
}

report() {
  local cpu mem disk net load_avg uptime payload
  cpu=$(cpu_usage)
  read -r mem_used mem_total swap_used swap_total <<<"$(mem_info)"
  read -r disk_used disk_total <<<"$(disk_info)"
  read -r net_in net_out <<<"$(net_rate)"
  load_avg=$(cat /proc/loadavg)
  uptime=$(awk '{print int($1)}' /proc/uptime)

  payload=$(awk -v cpu="$cpu" -v load_avg="$load_avg" -v mu="$mem_used" -v mt="$mem_total" \
                -v su="$swap_used" -v st="$swap_total" -v du="$disk_used" -v dt="$disk_total" \
                -v ni="$net_in" -v no="$net_out" -v up="$uptime" -v interval="$INTERVAL" 'BEGIN {
    split(load_avg, L, " ");
    printf "{\"cpu\":%s,\"load1\":%s,\"load5\":%s,\"load15\":%s,\"mem_used\":%.0f,\"mem_total\":%.0f,\"swap_used\":%.0f,\"swap_total\":%.0f,\"disk_used\":%.0f,\"disk_total\":%.0f,\"net_in\":%.0f,\"net_out\":%.0f,\"uptime\":%.0f,\"interval_sec\":%d}",
      cpu, L[1], L[2], L[3], mu, mt, su, st, du, dt, ni, no, up, interval
  }')

  curl -fsS -m 20 -X POST "$URL/api/monitor/report" \
    -H "Authorization: Bearer $TOKEN" \
    -H 'Content-Type: application/json' \
    --data "$payload" >/dev/null
}

# ---------- 运行 ----------

if [ "$ONCE" = 1 ]; then
  report
  echo "已上报"
  exit 0
fi

# 有 root 且有 systemd：装成服务，开机自启，挂了自动重启
if [ "$(id -u)" = 0 ] && command -v systemctl >/dev/null 2>&1; then
  # 用 declare -f 把采集函数原样写进新文件。
  # 不能靠 $0 读回脚本本身：curl | bash 时 $0 是 bash，不是脚本文件，读不到内容。
  umask 077
  [ ! -e /usr/local/bin/moehub-agent ] || chmod 700 /usr/local/bin/moehub-agent
  {
    echo '#!/usr/bin/env bash'
    echo 'export LC_ALL=C'
    printf 'URL=%q\n' "$URL"
    printf 'TOKEN=%q\n' "$TOKEN"
    printf 'INTERVAL=%q\n' "$INTERVAL"
    declare -f cpu_usage mem_info disk_info net_total net_rate report
    echo 'while true; do report || true; sleep "$INTERVAL"; done'
  } >/usr/local/bin/moehub-agent
  chmod 700 /usr/local/bin/moehub-agent

  cat >/etc/systemd/system/moehub-agent.service <<'EOF'
[Unit]
Description=MoeHub server agent
After=network-online.target

[Service]
Type=simple
ExecStart=/usr/local/bin/moehub-agent
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
EOF

  systemctl daemon-reload
  if ! systemctl enable moehub-agent || ! systemctl restart moehub-agent; then
    echo "启用并启动 moehub-agent 服务失败" >&2
    exit 1
  fi

  echo "已装成 systemd 服务（moehub-agent），开机自启。"
  echo "看状态：systemctl status moehub-agent"
  echo "看日志：journalctl -u moehub-agent -f"
  exit 0
fi

# 没 root 权限或没有 systemd：直接前台循环
echo "以 $(id -un) 身份前台运行，每 $INTERVAL 秒上报一次。Ctrl+C 退出。"
while true; do
  report || echo "上报失败，稍后重试"
  sleep "$INTERVAL"
done
