#!/usr/bin/env bash
# Copies lib/sync.ts next to run.mts with its db import pointed at db-shim.ts.
set -euo pipefail
cd "$(dirname "$0")"
sed -e "s#from './db.js'#from './db-shim.ts'#" \
    -e "s#from './summaries.js'#from './summaries.under-test.ts'#" \
    -e "s#from './jobFilings.js'#from './jobFilings.under-test.ts'#" \
    -e "s#from '../src/#from '../../src/#" \
    -e "s#from './\(historyWindow\|nycDate\).js'#from '../../lib/\1.ts'#" \
    ../../lib/sync.ts > sync.under-test.ts
sed -e "s#from './db.js'#from './db-shim.ts'#" \
    -e "s#from '../src/#from '../../src/#" \
    ../../lib/summaries.ts > summaries.under-test.ts
sed -e "s#from './db.js'#from './db-shim.ts'#" \
    -e "s#from '../src/#from '../../src/#" \
    ../../lib/jobFilings.ts > jobFilings.under-test.ts
