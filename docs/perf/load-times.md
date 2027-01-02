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

The gate measured differently then: Clerk was blocked, so signed-out pages waited out the 5 s limit. Compare the two tables below with each other, not with this one.

## Live version against the new one (2027-01-02, same session, alternating)

Clerk answers, and signed-out visitors carry Clerk's signed-out cookie, as on a second visit. `c07fb5a` (live until 2027-01-02, when `5e9beda2` replaced it):

```
home                 ready 405  fcp 1340  lcp 1340  tbt 1070  cls 0  jsKB 497  dataKB 0  reads 0  twice 0
about                ready 354  fcp 1208  lcp 1728  tbt 782  cls 0  jsKB 485  dataKB 0  reads 0  twice 0
formats              ready 692  fcp 1648  lcp 1648  tbt 1901  cls 0  jsKB 488  dataKB 0  reads 0  twice 0
demo                 ready 637  fcp 1752  lcp 1752  tbt 792  cls 0  jsKB 216  dataKB 0  reads 0  twice 0
mock-quick           ready 6205  fcp 1376  lcp 6140  tbt 1001  cls 0  jsKB 643  dataKB 61  reads 0  twice 0
league-home          ready 8190  fcp 1456  lcp 8140  tbt 1881  cls 0.001  jsKB 685  dataKB 72  reads 28  twice 7
league-teams         ready 5959  fcp 1356  lcp 6292  tbt 1149  cls 0.001  jsKB 631  dataKB 72  reads 12  twice 0
league-team          ready 8857  fcp 1480  lcp 9072  tbt 2363  cls 0.001  jsKB 821  dataKB 72  reads 29  twice 3
league-matchup       ready 7505  fcp 1520  lcp 7404  tbt 2457  cls 0  jsKB 823  dataKB 72  reads 27  twice 0
league-prep          ready 6838  fcp 1336  lcp 9128  tbt 1907  cls 0.107  jsKB 857  dataKB 72  reads 13  twice 0
league-free-agents   ready 523  fcp 1380  lcp 1720  tbt 1011  cls 0  jsKB 511  dataKB 0  reads 0  twice 0
room                 ready 7934  fcp 1428  lcp 11736  tbt 2182  cls 0.91  jsKB 869  dataKB 61  reads 7  twice 3
spectate             ready 9190  fcp 1552  lcp 6116  tbt 4338  cls 0.02  jsKB 787  dataKB 144  reads 3  twice 1
```

`9ec3ba1e` (new):

```
home                 ready 508  fcp 1624  lcp 1624  tbt 1169  cls 0  jsKB 274  dataKB 0  reads 0  twice 0
about                ready 386  fcp 1380  lcp 2088  tbt 551  cls 0  jsKB 251  dataKB 0  reads 0  twice 0
formats              ready 511  fcp 1752  lcp 1752  tbt 1213  cls 0  jsKB 254  dataKB 0  reads 0  twice 0
demo                 ready 649  fcp 1880  lcp 1880  tbt 1334  cls 0  jsKB 284  dataKB 0  reads 0  twice 0
mock-quick           ready 1868  fcp 1248  lcp 1508  tbt 648  cls 0.001  jsKB 326  dataKB 0  reads 0  twice 0
league-home          ready 5452  fcp 1572  lcp 5256  tbt 1621  cls 0.001  jsKB 507  dataKB 72  reads 11  twice 0
league-teams         ready 4477  fcp 1384  lcp 4476  tbt 701  cls 0.001  jsKB 472  dataKB 72  reads 7  twice 0
league-team          ready 4336  fcp 1368  lcp 4536  tbt 574  cls 0.001  jsKB 510  dataKB 72  reads 10  twice 0
league-matchup       ready 4224  fcp 1488  lcp 4340  tbt 705  cls 0  jsKB 481  dataKB 61  reads 9  twice 0
league-prep          ready 4768  fcp 1464  lcp 3988  tbt 1173  cls 0.043  jsKB 614  dataKB 124  reads 13  twice 0
league-free-agents   ready 409  fcp 1412  lcp 3904  tbt 652  cls 0  jsKB 446  dataKB 0  reads 13  twice 1
room                 ready 6152  fcp 1544  lcp 1544  tbt 1412  cls 0.004  jsKB 646  dataKB 61  reads 4  twice 2
spectate             ready 6397  fcp 1668  lcp 4656  tbt 1613  cls 0.019  jsKB 553  dataKB 144  reads 3  twice 1
```

- `home` and `about` paint 0.1 to 0.3 s later than before (three pairs, both orders) with 45% less JavaScript. `demo` is level.
- `league-free-agents`: `ready` is the heading. The old build had read no data yet when measuring stopped, so compare neither its `lcp` nor its `reads`.
- `room`: its `lcp` is chance (an animated sprite lands around the moment measuring stops). Compare `ready`.
