import { ensureDbReady } from "./index";

async function main() {
  await ensureDbReady();
  console.log("AcmeFans database initialized and seeded.");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
