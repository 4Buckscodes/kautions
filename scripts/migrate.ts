import { getPool, closeDb } from "../src/core/db/client";
import { migrate } from "../src/core/db/migrate";

const reset = process.argv.includes("--reset");
const applied = await migrate(getPool(), { reset });
console.log(reset ? "Schema reset." : "", applied.length ? `Applied: ${applied.join(", ")}` : "Schema up to date.");
await closeDb();
