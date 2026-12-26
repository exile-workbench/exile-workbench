// Fixture: the grading worker importing DuckDB itself, outside packages/store/src/duckdb. A bare import: @duckdb/node-api does not resolve here, so no value of it is used.
import '@duckdb/node-api';

export const planted = true;
