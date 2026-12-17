import init001 from "../migrations/001_init.sql" with { type: "text" };
import polling002 from "../migrations/002_polling.sql" with { type: "text" };
import flowDisabled003 from "../migrations/003_flow_disabled.sql" with { type: "text" };
import crons004 from "../migrations/004_crons.sql" with { type: "text" };
import alias005 from "../migrations/005_item_alias.sql" with { type: "text" };
import unarchive006 from "../migrations/006_unarchive_event.sql" with { type: "text" };

/** Ordered: index + 1 is the `user_version` each migration leaves behind. Keys are file names. */
export const MIGRATIONS: readonly (readonly [string, string])[] = [
  ["001_init.sql", init001],
  ["002_polling.sql", polling002],
  ["003_flow_disabled.sql", flowDisabled003],
  ["004_crons.sql", crons004],
  ["005_item_alias.sql", alias005],
  ["006_unarchive_event.sql", unarchive006],
];
