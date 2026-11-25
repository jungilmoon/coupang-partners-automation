// Worker entry point. BullMQ queues and the KST batch schedule arrive in step 7.
import { loadRootEnv } from "./env";

loadRootEnv();

const mock = process.env.COUPANG_MOCK !== "false";
console.log(`[worker] started (COUPANG_MOCK=${mock}). No jobs registered yet.`);
