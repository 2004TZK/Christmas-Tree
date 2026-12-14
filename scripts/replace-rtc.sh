#!/usr/bin/env bash
# No arguments: initial migration. --harden: secure an existing Christmas release in place.
set -euo pipefail
umask 022
cd "$(dirname "$0")"
host=www.xingpan.cloud
enabled=/etc/nginx/sites-enabled/rtc-basic
original=/etc/nginx/sites-available/rtc-basic
cert=/etc/letsencrypt/live/$host
base=/var/www/christmas-tree
release=''

[[ $EUID == 0 ]] || { echo 'Run as root'; exit 1; }
[[ -L $enabled ]] || { echo 'Expected a site symlink.'; exit 1; }
active=$(readlink -f "$enabled")
if [[ $# == 1 && $1 == --harden ]]; then
  [[ $active =~ ^/etc/nginx/sites-available/christmas-release-[a-zA-Z0-9]+$ ]] ||
    { echo 'Expected an existing Christmas site. No changes made.'; exit 1; }
  original=$active
  release="$base/${active##*/christmas-}"
  [[ $(realpath -e "$release") == "$release" ]] || exit 1
  grep -Fxq "    root $release;" "$original"
elif [[ $# == 0 && $active == "$original" ]]; then
  grep -Eq '^[[:space:]]*root[[:space:]]+/opt/rtc-basic/build[[:space:]]*;' "$original"
  sha256sum --check --quiet SHA256SUMS
else
  echo 'Unexpected site or arguments. Use --harden only for an existing Christmas release.'
  exit 1
fi
grep -Eq '^[[:space:]]*server_name[[:space:]]+www\.xingpan\.cloud[[:space:]]*;' "$original"
source_dir=${release:-dist}
for file in "$cert/fullchain.pem" "$cert/privkey.pem" "$source_dir/index.html" "$source_dir/models/hand_landmarker-float16-v1.task"; do
  [[ -s $file ]] || { echo "Missing $file"; exit 1; }
done
unexpected=$(find "$source_dir" ! -type f ! -type d -print -quit)
[[ -d $source_dir && ! -L $source_dir && -z $unexpected ]] ||
  { echo 'Release must contain only directories and plain files.'; exit 1; }
nginx -t
systemctl is-active --quiet nginx
if [[ $# == 0 ]]; then
  install -d -m 755 "$base"
  release=$(mktemp -d "$base/release-XXXXXXXX")
  cp -R dist/. "$release/"
  chmod -R u=rwX,go=rX "$release"
fi
config=/etc/nginx/sites-available/christmas-${release##*/}-secure
[[ ! -e $config && ! -L $config ]] || { echo 'Configuration already exists. Check previous run.'; exit 1; }
backup=$(mktemp -d /root/rtc-backup-XXXXXXXX)
cp -a "$original" "$backup/rtc-basic"
find "$release" -type f -print0 > "$backup/files"
echo "Previous configuration backed up in $backup"

# Use a static-only virtual host so no RTC proxy routes remain on the www site.
cat > "$config" <<EOF
limit_req_zone \$binary_remote_addr zone=tree_requests:2m rate=20r/s;
limit_conn_zone \$binary_remote_addr zone=tree_clients:2m;
map \$uri \$tree_cache {
    default "no-cache";
    ~^/assets/ "public, max-age=31536000, immutable";
}
server {
    listen 80;
    server_name $host;
    server_tokens off;
    if (\$request_method !~ ^(GET|HEAD)\$) { return 405; }
    return 301 https://$host\$request_uri;
}
server {
    listen 443 ssl;
    server_name $host;
    ssl_certificate $cert/fullchain.pem;
    ssl_certificate_key $cert/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    root $release;
    server_tokens off;
    autoindex off;
    disable_symlinks on;
    if (\$host != $host) { return 421; }
    if (\$request_method !~ ^(GET|HEAD)\$) { return 405; }
    client_max_body_size 16k;
    client_header_timeout 15s;
    client_body_timeout 15s;
    keepalive_timeout 30s;
    send_timeout 30s;
    max_ranges 1;
    limit_req zone=tree_requests burst=100 nodelay;
    limit_req_status 429;
    limit_conn tree_clients 40;
    limit_conn_status 429;
    add_header Cache-Control \$tree_cache;
    add_header X-Content-Type-Options nosniff always;
    add_header X-Frame-Options DENY always;
    add_header Referrer-Policy no-referrer always;
    add_header Strict-Transport-Security "max-age=86400" always;
    add_header Permissions-Policy "camera=(self), microphone=(), geolocation=(), payment=()" always;
    add_header Content-Security-Policy "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; font-src 'self'; connect-src 'self'; worker-src 'self'" always;
    gzip on;
    gzip_types application/javascript text/javascript text/css application/json application/wasm image/svg+xml;
    location = / { try_files /index.html =404; }
    # Reject unknown paths after the request limits have run.
    location / { try_files "" =404; }
EOF

# Generate exact routes for this build. No arbitrary files or future uploads are served.
while IFS= read -r -d '' file; do
  path=${file#"$release/"}
  case "$path" in
    index.html|favicon.svg|fonts/OFL.txt|mediapipe/LICENSE.txt|mediapipe/resources.json) ;;
    *)
      [[ $path =~ ^(assets/[A-Za-z0-9_.-]+\.(css|js)|photos/[a-z0-9-]+\.jpg|fonts/[a-z0-9-]+\.ttf|models/hand_landmarker-float16-v1\.task|mediapipe/wasm/vision_wasm(_nosimd)?_internal\.(js|mjs|wasm))$ ]] || continue ;;
  esac
  mime=''
  case "$path" in
    *.mjs) mime='types { application/javascript mjs; }' ;;
    *.wasm) mime='types { application/wasm wasm; }' ;;
  esac
  printf '    location = /%s { %s try_files $uri =404; }\n' "$path" "$mime" >> "$config"
done < "$backup/files"
echo '}' >> "$config"

# Stage the link outside the included sites-enabled glob.
switch_site() {
  local link="$config.link"
  ln -s "$1" "$link" && mv -Tf "$link" "$enabled"
}
rollback() {
  echo 'Deployment failed. Restoring previous site.' >&2
  switch_site "$original" && nginx -t && systemctl reload nginx && mv "$config" "$backup/failed.conf" ||
    echo "Check $enabled immediately. Backup: $backup" >&2
}
switch_site "$config"
trap 'rollback' EXIT
nginx -t
systemctl reload nginx
check_site() {
  curl --noproxy '*' --resolve "$host:443:127.0.0.1" --max-time 8 -fsS -D "$backup/headers" "https://$host/" |
    cmp -s - "$release/index.html" && grep -qi '^Content-Security-Policy:' "$backup/headers"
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
