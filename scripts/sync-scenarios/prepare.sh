#!/usr/bin/env bash
# Copies lib/sync.ts next to run.mts with its db import pointed at db-shim.ts.
set -euo pipefail
cd "$(dirname "$0")"
sed "s#from './db.js'#from './db-shim.ts'#" ../../lib/sync.ts > sync.under-test.ts
