#!/usr/bin/env bash
# Chạy trên VPS Linux. Được lệnh `npm run len-vps` gửi sang cùng gói ứng dụng; chạy lại để cập nhật, dữ liệu trên VPS được giữ.
set -euo pipefail
GOI="$(cd "$1" && pwd)"; NODE_V="$2"; GOC="${GOC:-/opt/meme-radar}"; THU="${THU:-}"; TEN=meme-radar
loi() { echo "LỖI: $*" >&2; exit 1; }
[ -n "$THU" ] || [ "$(id -u)" = 0 ] || loi "Cần đăng nhập VPS bằng root"
[ -n "$THU" ] || command -v systemctl >/dev/null || loi "VPS này không có systemd. Dùng Ubuntu 22.04 trở lên"
command -v curl >/dev/null || loi "Thiếu curl. Chạy: apt install -y curl"
case "$(uname -m)" in x86_64) A=x64 ;; aarch64) A=arm64 ;; *) loi "Chưa hỗ trợ loại máy $(uname -m)" ;; esac
[ ! -e "$GOC" ] || [ -e "$GOC/.meme-radar" ] || loi "Thư mục $GOC đã có và không phải của ứng dụng này"
mkdir -p "$GOC/app"; touch "$GOC/.meme-radar"

if [ "$("$GOC/node/bin/node" -v 2>/dev/null || true)" != "$NODE_V" ]; then
  echo "Tải Node $NODE_V"; F="node-$NODE_V-linux-$A.tar.gz"; T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
  curl -fsSL --retry 3 "https://nodejs.org/dist/$NODE_V/$F" -o "$T/$F"; curl -fsSL --retry 3 "https://nodejs.org/dist/$NODE_V/SHASUMS256.txt" -o "$T/sum"
  (cd "$T" && grep " $F\$" sum | sha256sum -c - >/dev/null) || loi "Tệp Node tải về không đúng mã kiểm tra"
  rm -rf "$GOC/node.moi"; mkdir "$GOC/node.moi"; tar -xzf "$T/$F" -C "$GOC/node.moi" --strip-components=1; rm -rf "$GOC/node"; mv "$GOC/node.moi" "$GOC/node"
fi
"$GOC/node/bin/node" -e 0 || loi "Hệ điều hành quá cũ. Dùng Ubuntu 22.04 trở lên"

[ -n "$THU" ] || systemctl stop "$TEN" 2>/dev/null || true
for d in src fixtures node_modules; do rm -rf "${GOC:?}/app/$d"; cp -r "$GOI/$d" "$GOC/app/$d"; done; cp "$GOI/package.json" "$GOC/app/"
# Dữ liệu và cấu hình chỉ được chép ở lần cài đầu.
[ -e "$GOC/app/data/live.db" ] || { mkdir -p "$GOC/app/data"; cp "$GOI/data/live.db" "$GOC/app/data/live.db"; }
[ -e "$GOC/app/config" ] || cp -r "$GOI/config" "$GOC/app/config"
# Khóa có giá trị ở máy gửi thay khóa cũ; khóa trống thì giữ khóa đang có trên VPS.
( umask 077; "$GOC/node/bin/node" -e '
const fs=require("fs"),{parseEnv}=require("util"),[moi,cu]=process.argv.slice(1),d=f=>fs.existsSync(f)?parseEnv(fs.readFileSync(f,"utf8")):{},o=d(cu);
for(const[k,v]of Object.entries(d(moi)))if(v)o[k]=v;delete o.RADAR_PORT;fs.writeFileSync(cu,Object.entries(o).filter(x=>x[1]).map(([k,v])=>`${k}=${v}\n`).join(""),{mode:0o600});' "$GOI/env.moi" "$GOC/app/.env" )
chmod 600 "$GOC/app/.env"
[ -z "$THU" ] || { echo "THỬ XONG"; exit 0; }

id "$TEN" >/dev/null 2>&1 || useradd --system --no-create-home --home-dir "$GOC/app" --shell /usr/sbin/nologin "$TEN"
chown -R "$TEN:$TEN" "$GOC/app"
cat > "/etc/systemd/system/$TEN.service" <<U
[Unit]
Description=Meme Radar, quy ao chi doc
After=network-online.target
Wants=network-online.target
[Service]
User=$TEN
WorkingDirectory=$GOC/app
ExecStart=$GOC/node/bin/node --no-warnings src/start.ts
Restart=always
RestartSec=10
NoNewPrivileges=yes
PrivateTmp=yes
ProtectHome=yes
ProtectSystem=strict
ReadWritePaths=$GOC/app
[Install]
WantedBy=multi-user.target
U
systemctl daemon-reload; systemctl enable --quiet "$TEN"; systemctl restart "$TEN"
echo "Chờ ứng dụng khởi động"
for _ in $(seq 30); do sleep 2; curl -fs -m 2 -o /dev/null http://127.0.0.1:8877/api/meta && { echo "MEME-RADAR-CHAY"; exit 0; }; done
journalctl -u "$TEN" -n 20 --no-pager >&2; loi "Ứng dụng chưa chạy được, xem nhật ký phía trên"
