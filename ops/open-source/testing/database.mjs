// One migrated schema for a whole test file, emptied before each test: migrating for every test is what makes them slow.
import { after, before } from "node:test";
import { bancoDeTeste, semBanco } from "../../tests/database-fixture.mjs";

export function sharedDatabase() {
  const cleanups = [];
  let banco;
  if (!semBanco) before(async () => { banco = await bancoDeTeste({ after: (fn) => cleanups.push(fn) }, { migrado: true }); });
  after(async () => { for (const fn of cleanups) await fn(); });
  return async () => {
    await banco.consultar("truncate open_source_reads, open_source_events, open_source_threads, open_source_rounds, open_source_publications, open_source_talks, conversas restart identity cascade");
    return banco;
  };
}
