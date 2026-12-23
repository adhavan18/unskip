alasql · December 22, 2026 · night shift report

# 57 tests are back at work. 2 of them after repairs.

28 of them guard code that no other test runs.

SonarQube passed every merged change.

## Your call
1. **3. VALUE** · test/test269.js:46, the same for 4 more tests in this file
   Decide whether `test269.js` may reset `alasql.options.modifier` after "3. VALUE" (a test or cleanup change the rules currently forbid), because without that, enabling the test makes later test files fail.
1. **2. One table** · test/test117.js:26
   Should `sum(b)` over a join where both tables have `b` raise an ambiguity error, as it does now, or read `b` from the first table (`one`), as the test expects?
   `- found in two, it is ambiguous (4.x throws)`
1. **J) OPEN CURSOR syntax still works** · test/test2224.js:119
   Is SQL cursor support (DECLARE ... CURSOR, OPEN, FETCH, CLOSE) a feature you intend to build, or should this test stay skipped or be removed?
   `: DECLARE Literal CURSOR FOR Select`
1. **1. WHILE BREAK** · test/test210.js:12
   Should the test's `--` comments be removed (or ended with real newlines) so that it actually exercises WHILE with CONTINUE?
   `-- PRINT 1,@i, @i*10;\`
1. **7. RECORDSET** · test/test269.js:105
   Should the test expect a Recordset with columns in the current b, c, a order, or is `SELECT t1.*, t2.*` over `?` meant to list columns as a, b, c?
   `['RECORDSET', ({rows: res, columns}) => new alasql.Recordset({columns: columns, data: res})],`

<details><summary>37 more decisions</summary>

1. **3. Empty test on param throws error** · test/test270.js:40
   Is RECORDSET output meant to be an `alasql.Recordset` instance, so the test should compare `res.data` and `res.columns` rather than expect a plain object?
   `['RECORDSET', ({rows: res, columns}) => new alasql.Recordset({columns: columns, data: res})],`
1. **3. JOINed source** · test/test290.js:21
   Should JOIN accept an inline @[...] JSON source, and if so, what rows should this query return?
   `{ $$ = {json:new yy.Json({value:$1,as:$3})}; }`
1. **3. SELECT inside SEARCH** · test/test292.js:22
   Was a SELECT subquery inside SEARCH (such as `SEARCH a (SELECT SUM(c) FROM b) FROM ?`) ever meant to be supported, or was this test only a sketch of a possible feature?
   `| SEARCH SearchSelector* IntoClause SearchFrom?`
1. **2. Search inside select** · test/test292.js:16
   Is `(SEARCH ... FROM _)` inside a SELECT, searching the current outer row, meant to be a supported feature?
   `statement.query = {};`
1. **2. CREATE TABLES** · test/test295.js:19
   Is AlaSQL meant to support MySQL's `SHOW CREATE DATABASE` and the `\G` terminator, or was this tutorial script only an aspirational compatibility check?
   `: SHOW CREATE TABLE Table`
1. **3. CREATE TABLES** · test/test295.js:220
   Is AlaSQL meant to support MySQL's `DESCRIBE`/`DESC table` (and the other MySQL-only syntax in this test, such as `DROP FOREIGN KEY`), or is this tutorial script only aspirational?
   `describe('Test 86 - DESCRIBE TABLE', function () {`
1. **2. CREATE TABLES** · test/test296.js:19
   Is AlaSQL meant to support T-SQL stored procedures (CREATE/DROP PROCEDURE and EXECUTE with procedure bodies), or is this script only an aspirational compatibility test?
   `| CreateProcedure`
1. **4. DROP DATABASE** · test/test296.js:371
   Are T-SQL stored procedures (CREATE PROCEDURE, and EXECUTE without parentheses) meant to be supported, or should these tests stay switched off?
   `| CreateProcedure`
1. **4. DROP DATABASE** · test/test296.js:398
   Should the final test in test/test296.js drop test296, the database this file creates, instead of test295?
   `alasql('CREATE DATABASE test296;USE test296');`
1. **4. DROP DATABASE** · test/test296.js:376
   Are T-SQL stored procedures (CREATE PROCEDURE, and EXECUTE with named @parameters) meant to be supported, or is this test only a placeholder for a feature that was never planned?
   `'EXECUTE'										return 'CALL'`
1. **4. DROP DATABASE** · test/test296.js:381
   Is CREATE PROCEDURE / EXECUTE of stored procedures meant to be supported, or should this test stay disabled until it is built?
   `| CreateProcedure`
1. **1. CREATE DATABASE** · test/test297.js:16
   Is test '1. CREATE DATABASE' a leftover duplicate of the `before` hook's setup that should be removed, rather than a sign that re-creating an existing database should succeed?
   `alasql('CREATE DATABASE test297;USE test297');`
1. **2.Tests** · test/test299.js:14
   Was a bare `AUTO_INCREMENT` ever meant to be a valid statement on its own, or is this test a leftover parser experiment?
   `var res = alasql(' AUTO_INCREMENT');`
1. **11. SEARCH EX JSON** · test/test302.js:119
   Should `TO @var` collect values only along each result's own search path (as test 337 #8 expects), or accumulate them across all results, as this test assumes?
   `alasql.vars[sel.args[0]] = oldv;`
1. **2. FACTS** · test/test329.js:14
   Is Prolog-style `:-` fact syntax meant to be a supported feature, or is it an abandoned experiment whose tests should stay skipped?
   `// Prolog plugin`
1. **3. RULES** · test/test329.js:21
   Are Prolog rules with variables, such as `son(@x,@y) :- parent(@y,@x)`, a feature you intend AlaSQL to support, or was this test only a sketch of an idea that was never implemented?
   `| Literal LPAR TermsList RPAR`
1. **4. QUERY** · test/test329.js:27
   Are Prolog-style `?-` queries meant to be supported now, or is this test a placeholder for a feature that has not been built yet?
   `: QUESTIONDASH FuncValue`
1. **2. SET PARAMS** · test/test340.js:14
   Is `SET PARAMS = {...}` meant to be a supported statement that makes each property available as a `$name` parameter, or was it only a proposed feature?
   `| SET Literal EQ Expression`
1. **3. Change params property** · test/test340.js:33
   Should this test compare the results in statement order, [100, 1, 200], without calling .sort(), as test341.js does?
   `assert.deepStrictEqual(res.sort(), [100, 1, 200]);`
1. **4. JavaScript way** · test/test341.js:36
   Should test 4 expect `SET @a = "who".length` to return 1 (perhaps then checking that `@a` holds the length, written with `-`), or was it meant to be a different query that returns [6,6,7]?
   `let result = 1;`
1. **5. JavaScript way** · test/test341.js:42
   Is `column.length` with a dot meant to become JavaScript property access, or is `column-length` the only intended syntax?
   `| Literal DOT Literal
		{ $$ = new yy.Column({columnid: $3, tableid: $1});}`
1. **2. SEARCH 8 queens** · test/test346.js:19
   Is AlaSQL meant to support Oracle-style `CONNECT BY LEVEL`, and if so, what result should this test expect instead of `1`?
   `(select level a from dual connect by level <= 8)`
1. **2. Gives correct results** · test/test361.js:28
   Was `1234` only a placeholder, so the test should instead expect a Recordset containing `true` for `recordset of`, `true` for `=1 in (select 1)`, and one row for `select 1 where 1 in (select 1)`?
   `['RECORDSET', ({rows: res, columns}) => new alasql.Recordset({columns: columns, data: res})],`
1. **2. Prepare test data** · test/test392.js:19
   Should this test be removed or rewritten without Array.observe, or is AlaSQL meant to offer its own way to observe table data changes (issue #499)?
   `Array.observe(alasql.databases.test392.tables.one.data, function (args) {`
1. **1.4. INNER AND OUTER** · test/test407.js:65
   Should the expected rows be corrected to ['ABC', 'ABC', 'ABC'], [undefined, undefined, 'C'] as separate elements, so the test can then track the multi-table OUTER JOIN bug?
   `['ABC', 'ABC', 'ABC'][(undefined, undefined, 'C')],`
1. **3.3. RIGHT AND RIGHT** · test/test407.js:154
   Is AlaSQL meant to return RIGHT JOIN results in the right table's row order without ORDER BY, or is matched-rows-first order acceptable?
   `'SELECT one.id AS a, two.id AS b, three.id AS c FROM one RIGHT JOIN two ON one.id = two.id RIGHT JOIN three ON two.id = three.id'`
1. **3.4. RIGHT AND OUTER** · test/test407.js:167
   Is the row order in test 3.4 (following table two, e.g. 'B' before 'AB') a required behaviour, or should the test expect the engine's matched-rows-first order, given that the query has no ORDER BY?
   `'SELECT one.id AS a, two.id AS b, three.id AS c FROM one RIGHT JOIN two ON one.id = two.id LEFT JOIN three ON two.id = three.id'`
1. **4.3. OUTER AND RIGHT** · test/test407.js:209
   Should a RIGHT JOIN without ORDER BY return rows in the right table's order, or is the current order (matched rows first, then unmatched) acceptable, so that the test's expected order should be changed?
   `'SELECT one.id AS a, two.id AS b, three.id AS c FROM one OUTER JOIN two ON one.id = two.id RIGHT JOIN three ON two.id = three.id'`
1. **2. CREATE DATABASE** · test/test409.js:50
   Is database backup and restore (`storeDatabase`/`restoreDatabase`) meant to be an AlaSQL feature, or was this test only an unfinished experiment?
   `alasql.restoreDatabase = function (obj, databaseid) {};`
1. **1. CREATE CLASS** · test/test302.js:32
   Is this test a leftover from before database creation moved into the `before` hook, so that it can be removed or changed to use `CREATE DATABASE IF NOT EXISTS`?
   `alasql('CREATE DATABASE test302;USE test302');`
1. **1. CREATE DATABASE** · test/test317.js:23
   Is test "1. CREATE DATABASE" a leftover from before the setup moved into the `before` hook, so it can be removed, or should it create the database some other way?
   `alasql('CREATE DATABASE test317; USE test317');`
1. **2. Simple graph** · test/test317.js:28
   Is test 2 a leftover from before the class and graph setup moved into the `before` hook, so that it can be removed or stop re-creating `loves` and `hates`?
   `alasql('CREATE CLASS loves; CREATE CLASS hates');`
1. **2. CREATE CLASS** · test/test302.js:37
   Is this test a leftover from before the before() hook created Person, so that it should be removed or changed to use a class that does not exist yet?
   `alasql('CREATE CLASS Person; CREATE CLASS Country; CREATE CLASS City');`
1. **3. CREATE CLASS Country and City, INSERT data** · test/test302.js:46
   Should test 3 be removed or changed to stop re-creating Country and City, since the `before` hook now creates and populates them?
   `alasql('CREATE CLASS Person; CREATE CLASS Country; CREATE CLASS City');`
1. **10. SEARCH TO** · test/test302.js:108
   Is `TO @var` meant to collect values only along the current search path (num 1 for every city), or to accumulate across all matches as this test expects (1, 2, 3, 4)?
   `newv = oldv.slice(0);`
1. **1.3. INNER AND RIGHT** · test/test407.js:52
   Should test 1.3 expect the matched ['ABC','ABC','ABC'] row first, as the passing join tests do, or is AlaSQL meant to return RIGHT JOIN rows in the right table's order when there is no ORDER BY?
   `'SELECT one.id AS a, two.id AS b, three.id AS c FROM one LEFT JOIN two ON one.id = two.id OUTER JOIN three ON two.id = three.id'`
1. **2.3. LEFT AND RIGHT** · test/test407.js:99
   Without ORDER BY, should this RIGHT JOIN return rows in the right table's order (C, BC, AC, ABC), or is matched-rows-first order (ABC, C, BC, AC) acceptable?
   `'SELECT one.id AS a, two.id AS b, three.id AS c FROM one RIGHT JOIN two ON one.id = two.id INNER JOIN three ON two.id = three.id'`

</details>

## Back at work
### test/test308.js
- 2. SET selector (line 14) [PR 57](https://github.com/adhavan18/alasql/pull/57)
  Repaired. Without the repair this test fails, and none of the other 3,371 tests noticed the bug.
  Failed in every old release we tried.
  A parenthesised SEARCH is compiled as a subquery, but its statement has an empty `query` with no `columnScope`, so reading `.correlated` throws. Returning [10,20] matches SEARCH's own result list; I infer that from the code, as I found no documentation, and fixing only the crash may yield 10 if the scalar-subquery rule is applied to SEARCH.
- 3. SUM and other aggregators (line 24) [PR 30](https://github.com/adhavan18/alasql/pull/30)
  Noticed 1 of 1 planted bugs, and no other test noticed it.
  Runs 53 lines that no other test runs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
  in the built parser
### test/test407.js
- 2.4. LEFT AND OUTER (line 113) [PR 66](https://github.com/adhavan18/alasql/pull/66)
  Repaired. Without the repair this test fails, and none of the other 3,380 tests noticed the bug.
  Failed in every old release we tried.
  The README lists wrong results from OUTER/RIGHT JOIN across more than 2 tables as a limitation, so this is a known bug and the expected rows are correct. In `src/select/dojoin.js`, the pass for unmatched right-side rows clears only the immediately preceding source, so `one.id` keeps a stale 'ABC'.
### test/test301.js
- 2. Create vertices (line 14) [PR 26](https://github.com/adhavan18/alasql/pull/26)
  Noticed 1 of 1 planted bugs, and no other test noticed it.
  Runs 39 lines that no other test runs.
  Failed in every old release we tried.
  in the built parser
### test/test304.js
- 2. CLASS() selector (line 34) [PR 28](https://github.com/adhavan18/alasql/pull/28)
  Noticed 1 of 2 planted bugs, and no other test noticed it.
  Runs 8 lines that no other test runs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
  in the built parser
- 5. STAR and QUESTION selectors in GRAPHS (line 81) [PR 29](https://github.com/adhavan18/alasql/pull/29)
  Noticed 1 of 3 planted bugs, and no other test noticed it.
  Runs 44 lines that no other test runs.
  Failed in every old release we tried.
  in the built parser
<details><summary>51 more tests</summary>

### test/test308.js
- 4. SUM with nested selector (line 51) [PR 31](https://github.com/adhavan18/alasql/pull/31)
  Noticed 1 of 2 planted bugs, and no other test noticed it.
  Runs 53 lines that no other test runs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
  in the built parser
- 5. Complex SUM with tree selector (line 58) [PR 32](https://github.com/adhavan18/alasql/pull/32)
  Noticed 1 of 2 planted bugs, and no other test noticed it.
  Runs 53 lines that no other test runs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
- 7. SUM over graph (line 77) [PR 56](https://github.com/adhavan18/alasql/pull/56)
  Noticed 1 of 2 planted bugs, and no other test noticed it.
  Runs 89 lines that no other test runs.
  Failed in every old release we tried.
  in the built parser
- 10. SUM over graph (line 117) [PR 59](https://github.com/adhavan18/alasql/pull/59)
  Noticed 1 of 1 planted bugs, and no other test noticed it.
  Runs 4 lines that no other test runs.
  No old releases could be run.
  in the built parser
- 11. SUM over graph (line 130) [PR 60](https://github.com/adhavan18/alasql/pull/60)
  Noticed 1 of 2 planted bugs, and no other test noticed it.
  Runs 8 lines that no other test runs.
  No old releases could be run.
  in the built parser
- 9. SUM over graph (line 111) [PR 58](https://github.com/adhavan18/alasql/pull/58)
  Noticed 1 of 1 planted bugs.
  No old releases could be run.
- 8. SUM over graph (line 105) [PR 74](https://github.com/adhavan18/alasql/pull/74)
  Noticed 1 of 1 planted bugs.
  No old releases could be run.
### test/test337.js
- 7. SEARCH ROW (line 70) [PR 39](https://github.com/adhavan18/alasql/pull/39)
  Noticed 1 of 1 planted bugs, and no other test noticed it.
  Runs 10 lines that no other test runs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
  in the built parser
- 8. SEARCH TO (line 83) [PR 40](https://github.com/adhavan18/alasql/pull/40)
  Noticed 1 of 1 planted bugs, and no other test noticed it.
  Runs 24 lines that no other test runs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
  src/graph/search.js:349
- 9. SEARCH SET variable (line 102) [PR 41](https://github.com/adhavan18/alasql/pull/41)
  Noticed 1 of 1 planted bugs, and no other test noticed it.
  Runs 28 lines that no other test runs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
  in the built parser
- 10. SEARCH REPEAT (line 112) [PR 42](https://github.com/adhavan18/alasql/pull/42)
  Noticed 1 of 3 planted bugs, and no other test noticed it.
  Runs 30 lines that no other test runs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
  in the built parser
- 14. SEARCH REPEAT (line 150) [PR 43](https://github.com/adhavan18/alasql/pull/43)
  Noticed 1 of 3 planted bugs, and no other test noticed it.
  Runs 30 lines that no other test runs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
  in the built parser
- 15. SEARCH REPEAT with index (line 160) [PR 44](https://github.com/adhavan18/alasql/pull/44)
  Noticed 1 of 3 planted bugs, and no other test noticed it.
  Runs 40 lines that no other test runs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
  src/graph/search.js:268
- 16. SEARCH REPEAT with index (line 170) [PR 71](https://github.com/adhavan18/alasql/pull/71)
  Noticed 2 of 2 planted bugs, and no other test noticed it.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
  in the built parser
- 2. SEARCH RANGE (line 19) [PR 34](https://github.com/adhavan18/alasql/pull/34)
  Noticed 6 of 8 planted bugs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
- 3. SEARCH ^  (line 29) [PR 35](https://github.com/adhavan18/alasql/pull/35)
  Noticed 1 of 3 planted bugs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
- 4. SEARCH /  (line 39) [PR 36](https://github.com/adhavan18/alasql/pull/36)
  Noticed 1 of 3 planted bugs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
- 5. SEARCH WHERE  (line 49) [PR 37](https://github.com/adhavan18/alasql/pull/37)
  Noticed 5 of 8 planted bugs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
- 6. SEARCH AS and RETURN  (line 57) [PR 38](https://github.com/adhavan18/alasql/pull/38)
  Noticed 5 of 8 planted bugs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
- 12. SEARCH REPEAT (line 132) [PR 67](https://github.com/adhavan18/alasql/pull/67)
  Noticed 1 of 2 planted bugs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
- 13. SEARCH REPEAT (line 140) [PR 70](https://github.com/adhavan18/alasql/pull/70)
  Noticed 1 of 3 planted bugs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
### test/test301.js
- 3. Create vertices (line 29) [PR 48](https://github.com/adhavan18/alasql/pull/48)
  Noticed 1 of 1 planted bugs, and no other test noticed it.
  Runs 39 lines that no other test runs.
  Failed in every old release we tried.
  in the built parser
- 4. Create vertices (line 37) [PR 49](https://github.com/adhavan18/alasql/pull/49)
  Noticed 1 of 1 planted bugs, and no other test noticed it.
  Runs 39 lines that no other test runs.
  Failed in every old release we tried.
  in the built parser
- 5. Create vertices (line 43) [PR 50](https://github.com/adhavan18/alasql/pull/50)
  Noticed 1 of 1 planted bugs, and no other test noticed it.
  Runs 39 lines that no other test runs.
  Failed in every old release we tried.
  in the built parser
- 6. Create vertices (line 49) [PR 52](https://github.com/adhavan18/alasql/pull/52)
  Noticed 1 of 1 planted bugs, and no other test noticed it.
  Runs 44 lines that no other test runs.
  Failed in every old release we tried.
  in the built parser
### test/test302.js
- 6. SELECT ! (line 52) [PR 53](https://github.com/adhavan18/alasql/pull/53)
  Noticed 1 of 1 planted bugs, and no other test noticed it.
  Runs 10 lines that no other test runs.
  Failed in every old release we tried.
  in the built parser
- 9. SEARCH AS (line 100) [PR 54](https://github.com/adhavan18/alasql/pull/54)
  Noticed 1 of 1 planted bugs, and no other test noticed it.
  Runs 15 lines that no other test runs.
  No old releases could be run.
  in the built parser
- 8. SEARCH # (line 90) [PR 72](https://github.com/adhavan18/alasql/pull/72)
  Noticed 1 of 1 planted bugs, and no other test noticed it.
  Runs 1 lines that no other test runs.
  No old releases could be run.
  src/graph/search.js:152
- 7. SEARCH # (line 84) [PR 73](https://github.com/adhavan18/alasql/pull/73)
  Noticed 1 of 2 planted bugs.
  Runs 1 lines that no other test runs.
  No old releases could be run.
### test/test304.js
- 6. STAR and QUESTION selectors in GRAPHS (line 105) [PR 55](https://github.com/adhavan18/alasql/pull/55)
  Noticed 1 of 1 planted bugs, and no other test noticed it.
  Runs 54 lines that no other test runs.
  Failed in every old release we tried.
  in the built parser
- 4. STAR and QUESTION selector (line 67) [PR 68](https://github.com/adhavan18/alasql/pull/68)
  Noticed 1 of 2 planted bugs.
  No old releases could be run.
- 3. PLUS selector (line 44) [PR 69](https://github.com/adhavan18/alasql/pull/69)
  Noticed 4 of 8 planted bugs.
  No old releases could be run.
### test/test317.js
- 4. Simple graph (line 33) [PR 62](https://github.com/adhavan18/alasql/pull/62)
  Noticed 1 of 2 planted bugs, and no other test noticed it.
  Runs 14 lines that no other test runs.
  Failed in every old release we tried.
  in the built parser
- 5. Simple graph (line 39) [PR 63](https://github.com/adhavan18/alasql/pull/63)
  Noticed 1 of 1 planted bugs, and no other test noticed it.
  Runs 27 lines that no other test runs.
  Failed in every old release we tried.
  in the built parser
- 6. Simple graph (line 59) [PR 64](https://github.com/adhavan18/alasql/pull/64)
  Noticed 1 of 1 planted bugs, and no other test noticed it.
  Runs 27 lines that no other test runs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
  in the built parser
- 7. Simple graph (line 65) [PR 65](https://github.com/adhavan18/alasql/pull/65)
  Noticed 1 of 4 planted bugs, and no other test noticed it.
  Runs 28 lines that no other test runs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
  in the built parser
- 3. Simple graph (line 27) [PR 61](https://github.com/adhavan18/alasql/pull/61)
  Noticed 1 of 8 planted bugs.
  Failed in every old release we tried.
### test/test270.js
- 4. Empty test on table with columns (line 46) [PR 18](https://github.com/adhavan18/alasql/pull/18)
  Noticed 1 of 10 planted bugs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
- 6. Test on empty table without column definitions (line 60) [PR 19](https://github.com/adhavan18/alasql/pull/19)
  Noticed 1 of 12 planted bugs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
- 9. Test on empty table without column definitions (line 82) [PR 20](https://github.com/adhavan18/alasql/pull/20)
  Noticed 2 of 8 planted bugs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
- 9a. Test on table without column definitions (line 89) [PR 21](https://github.com/adhavan18/alasql/pull/21)
  Noticed 1 of 13 planted bugs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
- 10. Array on param with * (line 124) [PR 22](https://github.com/adhavan18/alasql/pull/22)
  Noticed 1 of 5 planted bugs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
- 11. Array with column (line 131) [PR 23](https://github.com/adhavan18/alasql/pull/23)
  Noticed 1 of 3 planted bugs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
- 13. Array with column from table (line 166) [PR 24](https://github.com/adhavan18/alasql/pull/24)
  Noticed 4 of 8 planted bugs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
### test/test290.js
- 2. SELECT (line 14) [PR 25](https://github.com/adhavan18/alasql/pull/25)
  Noticed 3 of 8 planted bugs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
### test/test297.js
- 3. UPDATE (line 29) [PR 27](https://github.com/adhavan18/alasql/pull/27)
  Noticed 4 of 8 planted bugs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
- 4. INSERT (line 40) [PR 51](https://github.com/adhavan18/alasql/pull/51)
  Noticed 7 of 8 planted bugs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
### test/test311.js
- 1. SEARCH DISTINCT, UNION ALL, and other selectors (line 14) [PR 33](https://github.com/adhavan18/alasql/pull/33)
  Noticed 5 of 8 planted bugs.
  Passed in every old release we tried, back to 0.3.0 (July 2016).
### test/test404.js
- 5. Test FULL OUTER JOIN with 3 tables without workaround (line 97) [PR 45](https://github.com/adhavan18/alasql/pull/45)
  Noticed 5 of 8 planted bugs.
  Failed in 0.4.6 (June 2018), then passed in every old release we tried from 0.5.3 (January 2020).
### test/test407.js
- 4.4. OUTER AND OUTER (line 222) [PR 46](https://github.com/adhavan18/alasql/pull/46)
  Noticed 1 of 16 planted bugs.
  Failed in 0.4.6 (June 2018), then passed in every old release we tried from 0.5.3 (January 2020).
### test/test611.js
- C) Sync AGGREGATE (line 82) [PR 47](https://github.com/adhavan18/alasql/pull/47)
  Noticed 1 of 6 planted bugs.
  Failed in every old release we tried.

</details>

## What went wrong
- Sent back 105 changes: the test passes but checks nothing.
- Sent back 33 changes: other tests broke.
- Sent back 23 changes: the test noticed none of the planted bugs.
- Sent back 3 changes: Setup may add text but may not delete existing text.
- Sent back 3 changes: the reviewer did not trust the change.
- Sent back 3 changes: the test still did not pass.
- Sent back 1 change: it changed more of the test file than allowed.
- SonarQube refused 2. SET selector: copied lines in percent 7.4, limit 3. Fixed and merged.
- Waited from 22:13 to 01:44: the model plan's allowance was used up.
- Stopped at 19:02, back at 19:02.
- Stopped at 21:18, back at 21:33.

## Still off
### Not enough proof
- * Reattach database (test/test604.js:105): the test passes but checks nothing
- 4. ROW (test/test269.js:54): other tests broke
- 8. Test on empty table without column definitions (test/test270.js:75): the test noticed none of the planted bugs
- 6a. MATRIX (test/test269.js:85): other tests broke
- 9c1. Test on table without column definitions (test/test270.js:110): the test noticed none of the planted bugs
- and 31 more in the log
### The test itself looks wrong
- 2. One table (test/test117.js:26): `b` is in both `one` and `two`, and `using a` merges only `a`, so throwing on the bare `b` is deliberate; the test expects it to be silently read from `one`.…
- 1. WHILE BREAK (test/test210.js:12): The test's backslash continuations leave no newline in the SQL string, so the first `--` comment swallows everything after `BEGIN`, including `END`. The lexer…
- 7. RECORDSET (test/test269.js:105): RECORDSET deliberately returns an alasql.Recordset instance, so strict equality with a plain object can never pass. The b, c, a column order also follows the…
- 3. Empty test on param throws error (test/test270.js:40): The result has the expected empty `data` and `columns`, and fails only because strict deep equality compares a `Recordset` instance with a plain object. The…
- 4. DROP DATABASE (test/test296.js:398): test296 creates database test296 but drops test295, which looks like a copy-paste from test295.js, and no earlier test in this file creates test295. The…
- and 19 more in the log
### Checks nothing
- Console (test/test064.js:7)
- CURSOR (test/test065.js:7)
- localStorage (test/test066.js:7)
- 3. One table (test/test117.js:32)
- 4. One table (test/test117.js:38)
- and 32 more in the log
### Cannot run here
- 4. +() and *() and NOT() (test/test301.js:72)
- 3. Create edges (test/test301.js:101)
- 3. Create edges (test/test301.js:128)
- 4. Create edges (test/test301.js:140)
- 9. DROP DATABASE (test/test301.js:147)
- and 8 more in the log
### Never finished
- J) OPEN CURSOR syntax still works (test/test2224.js:119): Cursor support was never enabled: the DECLARE/OPEN/CLOSE/FETCH CURSOR rules sit inside a comment block in the grammar, so DECLARE ... CURSOR cannot parse. I…
- 3. JOINed source (test/test290.js:21): The grammar accepts an inline JSON source after JOIN, but the compiler never handles it: `checkSources` reads `jn.table.tableid` and throws, and `join.js` has…
- 3. SELECT inside SEARCH (test/test292.js:22): The SEARCH grammar accepts only search selectors, and a parenthesised group may hold only selectors, so a SELECT subquery there cannot parse. I saw no SELECT…
- 2. Search inside select (test/test292.js:16): SEARCH as a subquery over the outer row was never built: the compiled search sets an empty `query` object, so the subquery compiler crashes reading…
- 2. CREATE TABLES (test/test295.js:19): The test runs a MySQL tutorial script, and the parser has no `SHOW CREATE DATABASE` rule, only `SHOW CREATE TABLE`. I found no documentation promising that…
- and 12 more in the log
### Needs the whole block
- Test 1889 - Ensure utils.isNode handles node and non-Node environments (test/test1889.js:6)
- Test 429 (test/test429.js:11)
- 'Test ' + test + ' UNIQUE keyword in localStorage' (test/test430.js:9)
- Test 604 - CREATE VIEW error with localStorage engine #604 (test/test604.js:16)
### Breaks a neighbouring test
- 99. DROP DATABASE (test/test302.js:130)
- 99. DROP DATABASE (test/test317.js:77)
- 1. Create database  (test/test308.js:31)
- 6. SUM over graph (test/test308.js:87)
- * Detach database (test/test604.js:100)

## Small print
279 model answers used. Tirion wrote 157 changes. Kept watch from 02:06 to 06:30, looked 27 times.