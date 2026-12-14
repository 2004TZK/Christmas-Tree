#!/usr/bin/env bash
# One-time switch of the existing www site. Run from the unpacked release.
set -euo pipefail
cd "$(dirname "$0")"
host=www.xingpan.cloud
enabled=/etc/nginx/sites-enabled/rtc-basic
original=/etc/nginx/sites-available/rtc-basic
cert=/etc/letsencrypt/live/$host
base=/var/www/christmas-tree

[[ $EUID == 0 ]] || { echo 'Run as root'; exit 1; }
[[ -L $enabled && $(readlink -f "$enabled") == "$original" ]] ||
  { echo 'Expected the original rtc-basic symlink. No changes made.'; exit 1; }
grep -Eq '^[[:space:]]*server_name[[:space:]]+www\.xingpan\.cloud[[:space:]]*;' "$original"
grep -Eq '^[[:space:]]*root[[:space:]]+/opt/rtc-basic/build[[:space:]]*;' "$original"
for file in "$cert/fullchain.pem" "$cert/privkey.pem" dist/index.html dist/models/hand_landmarker-float16-v1.task; do
  [[ -s $file ]] || { echo "Missing $file"; exit 1; }
done
sha256sum --check --quiet SHA256SUMS
nginx -t
systemctl is-active --quiet nginx
install -d -m 755 "$base"
release=$(mktemp -d "$base/release-XXXXXXXX")
cp -R dist/. "$release/"
chmod -R u=rwX,go=rX "$release"
config=/etc/nginx/sites-available/christmas-${release##*/}
backup=$(mktemp -d /root/rtc-backup-XXXXXXXX)
cp -a "$original" "$backup/rtc-basic"
echo "Previous configuration backed up in $backup"

# Use a static-only virtual host so no RTC proxy routes remain on the www site.
cat > "$config" <<EOF
server {
    listen 80;
    server_name $host;
    return 301 https://$host\$request_uri;
}
server {
    listen 443 ssl;
    server_name $host;
    ssl_certificate $cert/fullchain.pem;
    ssl_certificate_key $cert/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    root $release;
    index index.html;
    gzip on;
    gzip_types application/javascript text/javascript text/css application/json application/wasm image/svg+xml;
    location ^~ /assets/ {
        try_files \$uri =404;
        add_header Cache-Control "public, max-age=31536000, immutable";
    }
    location ~* \.mjs$ {
        types { application/javascript mjs; }
        try_files \$uri =404;
    }
    location ~* \.wasm$ {
        types { application/wasm wasm; }
        try_files \$uri =404;
    }
    location / {
        try_files \$uri \$uri/ =404;
        add_header Cache-Control "no-cache";
    }
}
EOF

# Stage the link outside the included sites-enabled glob.
switch_site() {
  local link="$config.link"
  ln -s "$1" "$link" && mv -Tf "$link" "$enabled"
}
rollback() {
  echo 'Deployment failed. Restoring previous site.' >&2
  switch_site "$original" && nginx -t && systemctl reload nginx ||
    echo "Check $enabled immediately. Backup: $backup" >&2
}
switch_site "$config"
trap 'rollback' EXIT
nginx -t
systemctl reload nginx
check_site() {
  curl --noproxy '*' --resolve "$host:443:127.0.0.1" --max-time 8 -fsS "https://$host/" |
    cmp -s - "$release/index.html"
}
for attempt in 1 2 3 4 5; do
  if check_site; then
    trap - EXIT
    echo "Published https://$host/ from $release"
    exit 0
  fi
  sleep 1
done
exit 1
