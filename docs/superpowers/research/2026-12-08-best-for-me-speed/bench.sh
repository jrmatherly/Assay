#!/bin/zsh
# usage: bench.sh <db> <sqlfile> [runs]; prints median of Time: lines
db=$1; f=$2; n=${3:-7}
for i in $(seq $n); do printf '%s\n' '\timing on' '\o /dev/null'; cat $f; done | docker exec -i assay-it-pg psql -U postgres -d $db 2>&1 | grep -o 'Time: [0-9.]*' | awk '{print $2}' | sort -n | awk '{a[NR]=$1} END{printf "median %.1f ms (min %.1f, max %.1f, n=%d)\n", a[int((NR+1)/2)], a[1], a[NR], NR}'
