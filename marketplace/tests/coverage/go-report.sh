#!/bin/sh
set -eu

# Keep the intermediate profiles in this disposable container.
profiles=$(mktemp -d)
go tool covdata textfmt -i=/coverage-input/go-runtime -o="$profiles/integration.out"
python3 -B /opt/coverage/report.py merge-go \
    /coverage-input/go-unit.out "$profiles/integration.out" "$profiles/go.out"
go tool cover -html="$profiles/go.out" -o=/coverage-report/go.html
go-cobertura -by-files -ignore-non-code-lines -strict \
    <"$profiles/go.out" >/coverage-report/go.cobertura.xml
cp "$profiles/go.out" /coverage-report/go.out
