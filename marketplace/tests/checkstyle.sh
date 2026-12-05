#!/bin/sh
set -eu

marketplace_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
docker build --output type=cacheonly --target web-checkstyle "$marketplace_dir"
docker build --output type=cacheonly --target server-checkstyle "$marketplace_dir"
