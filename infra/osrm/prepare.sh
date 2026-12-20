#!/usr/bin/env bash
# Descarga Argentina, recorta San Francisco (Córdoba) y procesa OSRM (MLD). Uso: prepare.sh [--refresh]
set -euo pipefail
cd "$(dirname "$0")/../.."

OSRM_IMAGE=ghcr.io/project-osrm/osrm-backend:v6.0.0
OSMIUM_IMAGE=iboates/osmium:1.19.0
BBOX=-62.16,-31.50,-62.00,-31.36
URL=https://download.geofabrik.de/south-america/argentina-latest.osm.pbf
DIR=data/osrm
mkdir -p "$DIR"

if [[ "${1:-}" == "--refresh" ]]; then
  rm -f "$DIR"/argentina-latest.osm.pbf "$DIR"/sf.osm.pbf "$DIR"/sf.osrm*
fi

if [[ ! -s $DIR/argentina-latest.osm.pbf ]]; then
  curl -fL --retry 3 -o "$DIR/argentina-latest.osm.pbf.tmp" "$URL"
  mv "$DIR/argentina-latest.osm.pbf.tmp" "$DIR/argentina-latest.osm.pbf"
fi

[[ -s $DIR/sf.osm.pbf ]] || docker run --rm -v "$PWD/$DIR:/data" "$OSMIUM_IMAGE" \
  extract -b "$BBOX" /data/argentina-latest.osm.pbf -o /data/sf.osm.pbf --overwrite

if [[ ! -s $DIR/sf.osrm.mldgr ]]; then
  osrm() { docker run --rm -v "$PWD/$DIR:/data" "$OSRM_IMAGE" "$@"; }
  osrm osrm-extract -p /opt/car.lua /data/sf.osm.pbf
  osrm osrm-partition /data/sf.osrm
  osrm osrm-customize /data/sf.osrm
fi
echo "OSRM listo en $DIR/sf.osrm"
