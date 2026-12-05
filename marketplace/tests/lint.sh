#!/bin/sh
set -eu

marketplace_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
docker build --output type=cacheonly --target web-lint "$marketplace_dir"
docker build --output type=cacheonly --target server-lint "$marketplace_dir"
