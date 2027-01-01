# Load times on a slow phone

Measured with `e2e/perf.gate.ts` (medians of 3; times in ms). `ready` = the content the visitor came for is visible, `tbt` = time the page is frozen, `cls` = how much the page jumps, `reads` = database requests, `twice` = repeated ones.

## Before, d7702cd (2027-01-01)

```
home                 ready 691  fcp 1888  lcp 1888  tbt 2059  cls 0  jsKB 509  dataKB 0  reads 0  twice 0
about                ready 687  fcp 1496  lcp 2232  tbt 2053  cls 0  jsKB 497  dataKB 0  reads 0  twice 0
formats              ready 810  fcp 1700  lcp 1700  tbt 2223  cls 0  jsKB 500  dataKB 0  reads 0  twice 0
demo                 ready 630  fcp 1764  lcp 1764  tbt 839  cls 0  jsKB 216  dataKB 0  reads 0  twice 0
mock-quick           ready 6835  fcp 1252  lcp 6724  tbt 1831  cls 0  jsKB 656  dataKB 61  reads 0  twice 0
league-home          ready 8556  fcp 1580  lcp 8480  tbt 2412  cls 0.001  jsKB 698  dataKB 72  reads 28  twice 9
league-teams         ready 6565  fcp 1484  lcp 6556  tbt 1867  cls 0.001  jsKB 644  dataKB 72  reads 12  twice 2
league-team          ready 8592  fcp 1440  lcp 8812  tbt 1890  cls 0.001  jsKB 837  dataKB 72  reads 29  twice 5
league-matchup       ready 8291  fcp 1504  lcp 8124  tbt 3081  cls 0  jsKB 836  dataKB 72  reads 29  twice 3
league-prep          ready 8003  fcp 1484  lcp 6880  tbt 4716  cls 0.09  jsKB 924  dataKB 124  reads 13  twice 2
league-free-agents   ready 550  fcp 1452  lcp 1820  tbt 1260  cls 0  jsKB 524  dataKB 0  reads 0  twice 0
room                 ready 13740  fcp 1508  lcp 1548  tbt 2916  cls 0.91  jsKB 873  dataKB 61  reads 7  twice 3
spectate             ready NaN  fcp 1564  lcp 11964  tbt 14457  cls 0.019  jsKB 801  dataKB 144  reads 3  twice 1
```
