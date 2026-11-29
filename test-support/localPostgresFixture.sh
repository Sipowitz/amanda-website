#!/usr/bin/env bash
set -euo pipefail
pgbin="$(pg_config --bindir)"
case "$1" in
 image) exit 0 ;;
 run)
  shift; name=''
  while (($#)); do case "$1" in --name) name="$2"; shift 2;; *) shift;; esac; done
  base="/tmp/$name"; mkdir -p "$base"; "$pgbin/initdb" -D "$base/data" -A trust -U postgres --no-locale >/dev/null
  "$pgbin/pg_ctl" -D "$base/data" -l "$base/log" -o "-k $base -c listen_addresses=''" -w start >/dev/null
  echo "$name" ;;
 exec)
  shift; options=''
  while [[ "$1" == -* ]]; do if [[ "$1" == '-e' ]]; then options="$2"; shift 2; else shift; fi; done
  name="$1"; shift; [[ "$1" == psql ]]; shift
  args=(); while (($#)); do if [[ "$1" == '-h' ]]; then shift 2; else args+=("$1"); shift; fi; done
  if [[ -n "$options" ]]; then export "$options"; fi
  exec "$pgbin/psql" -h "/tmp/$name" "${args[@]}" ;;
 rm)
  name="${@: -1}"; "$pgbin/pg_ctl" -D "/tmp/$name/data" -m immediate -w stop >/dev/null; rm -rf "/tmp/$name" ;;
 *) exit 1 ;;
esac
