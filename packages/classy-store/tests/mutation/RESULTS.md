# Mutation results

Written by `bun run test:mutation` after a run of every target file. Do not
edit it by hand. See the [guide](./README.md) for the rules and for how a
surviving mutant is handled.

Bun 1.4.5. Tests: `bun test src`.

| File                             | Mutants | Killed | Timed out | Equivalent | Unexplained |
| -------------------------------- | ------: | -----: | --------: | ---------: | ----------: |
| `src/core/core.ts`               |     948 |    915 |         5 |         28 |           0 |
| `src/core/ownership.ts`          |     148 |    136 |         3 |          9 |           0 |
| `src/snapshot/snapshot.ts`       |     300 |    291 |         0 |          9 |           0 |
| `src/collections/collections.ts` |     245 |    221 |        19 |          5 |           0 |
| `src/utils/persist/persist.ts`   |     606 |    604 |         0 |          2 |           0 |
| `src/utils/history/history.ts`   |     118 |    118 |         0 |          0 |           0 |
| `src/utils/equality/equality.ts` |     151 |    146 |         0 |          5 |           0 |
| Total                            |    2516 |   2431 |        27 |         58 |           0 |

## By rule

| Rule                  | Mutants | Killed | Timed out | Equivalent | Unexplained |
| --------------------- | ------: | -----: | --------: | ---------: | ----------: |
| ArithmeticOperator    |      14 |     14 |         0 |          0 |           0 |
| ArrayDeclaration      |      16 |     16 |         0 |          0 |           0 |
| AssignmentOperator    |       3 |      3 |         0 |          0 |           0 |
| BlockStatement        |     375 |    372 |         3 |          0 |           0 |
| BooleanLiteral        |     208 |    202 |         5 |          1 |           0 |
| ConditionalExpression |     941 |    896 |         4 |         41 |           0 |
| ConditionNegation     |     166 |    166 |         0 |          0 |           0 |
| EqualityOperator      |     192 |    189 |         0 |          3 |           0 |
| LogicalOperator       |     127 |    120 |         2 |          5 |           0 |
| MethodExpression      |      10 |     10 |         0 |          0 |           0 |
| ObjectLiteral         |      44 |     36 |         8 |          0 |           0 |
| OptionalChaining      |      28 |     27 |         0 |          1 |           0 |
| StatementRemoval      |     307 |    300 |         1 |          6 |           0 |
| StringLiteral         |      44 |     43 |         0 |          1 |           0 |
| UnaryOperator         |      14 |     14 |         0 |          0 |           0 |
| UpdateOperator        |      27 |     23 |         4 |          0 |           0 |
