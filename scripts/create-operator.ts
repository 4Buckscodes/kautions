// Creates an operator account for the /ops console (local use, or against any DATABASE_URL).
//   npx tsx scripts/create-operator.ts --email ada@example.com --name "Ada Obi" --role SENIOR_OPERATOR
//   echo "a long passphrase" | npx tsx scripts/create-operator.ts --email ... --name ... --role ADMIN --password-stdin
// Without --password-stdin a strong password is generated and printed ONCE. Roles: OPERATOR | SENIOR_OPERATOR | ADMIN.
import { randomBytes } from "node:crypto";
import { closeDb } from "../src/core/db/client";
import { createOperator, isOperatorRole } from "../src/core/operators/service";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/, "");
}

const email = arg("email");
const name = arg("name");
const role = arg("role") ?? "OPERATOR";
if (!email || !name || !isOperatorRole(role)) {
  console.error('Usage: create-operator.ts --email <email> --name "<full name>" [--role OPERATOR|SENIOR_OPERATOR|ADMIN] [--password-stdin]');
  process.exit(2);
}
const fromStdin = process.argv.includes("--password-stdin");
const password = fromStdin ? await readStdin() : randomBytes(18).toString("base64url");
try {
  const { id } = await createOperator({ email, fullName: name, role, password });
  console.log(`Created ${role} ${email} (${id}).`);
  if (!fromStdin) console.log(`Password (shown once, store it in a password manager): ${password}`);
} catch (err) {
  console.error(`Could not create the operator: ${(err as Error).message}`);
  process.exitCode = 1;
} finally {
  await closeDb();
}
