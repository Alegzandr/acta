/**
 * The schema as a ladder of migrations on `PRAGMA user_version` (ADR 0003).
 * Steps 1 to 14 are those of the Rust app, unchanged, so its databases open
 * here as they are.
 *
 * Additive only between releases: new tables, new nullable or defaulted
 * columns, new indexes. Code never uses `SELECT *` or positional inserts.
 */
import v01 from "./migrations/01.sql?raw";
import v02 from "./migrations/02.sql?raw";
import v03 from "./migrations/03.sql?raw";
import v04 from "./migrations/04.sql?raw";
import v05 from "./migrations/05.sql?raw";
import v06 from "./migrations/06.sql?raw";
import v07 from "./migrations/07.sql?raw";
import v08 from "./migrations/08.sql?raw";
import v09 from "./migrations/09.sql?raw";
import v10 from "./migrations/10.sql?raw";
import v11 from "./migrations/11.sql?raw";
import v12 from "./migrations/12.sql?raw";
import v13 from "./migrations/13.sql?raw";
import v14 from "./migrations/14.sql?raw";
import v15 from "./migrations/15.sql?raw";
import v16 from "./migrations/16.sql?raw";
import v17 from "./migrations/17.sql?raw";
import v18 from "./migrations/18.sql?raw";
import v19 from "./migrations/19.sql?raw";
import v20 from "./migrations/20.sql?raw";

/** Step `i` takes `user_version` from `i` to `i + 1`. */
export const MIGRATIONS: readonly string[] = [
  v01,
  v02,
  v03,
  v04,
  v05,
  v06,
  v07,
  v08,
  v09,
  v10,
  v11,
  v12,
  v13,
  v14,
  v15,
  v16,
  v17,
  v18,
  v19,
  v20,
];

export const SCHEMA_VERSION = MIGRATIONS.length;
