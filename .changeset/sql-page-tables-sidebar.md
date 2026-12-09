---
"@kamubase/core": patch
---

### Fixes

- The control panel's SQL page (`/_/sql`) is one piece: the tables are a sidebar of their own next to the main navigation, in its look (a search over tables and columns, a table's name runs it, its columns with their types open under it and go into the query at the cursor, the column count is read out as "9 saraketta"). On phones a "Taulut" button opens the list in a sheet. The editor, the Run button (the theme's primary), history and CSV download share one look, and the result is the same table as on the Tiedot page (row numbers, numbers right-aligned, NULL, sideways scroll, copy as TSV). The intro paragraph is gone; an error is one line, "Kysely epäonnistui: ...", and a cut result says "Näytetään 1000 ensimmäistä riviä".
