import { closeDb } from "../src/core/db/client";
import { seedDemo, seedProfiles, DEMO } from "../src/seed";

const profiles = await seedProfiles();
const { apiKey } = await seedDemo();
console.log(`Profiles: ${profiles.join(", ")}`);
console.log(`Demo tenant ${DEMO.tenantId}  API key: ${apiKey}`);
console.log(`Holder ${DEMO.holderId} · Payer ${DEMO.payerId} · Subject ${DEMO.subjectId}`);
console.log(`Mediators: ${DEMO.operatorId} (OPERATOR), ${DEMO.seniorOperatorId} (SENIOR_OPERATOR)`);
await closeDb();
