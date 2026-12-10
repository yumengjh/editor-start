import { describeDocStore } from "./conformance";
import { createMemoryStorage } from "./memory";

describeDocStore("memory", async () => ({ store: createMemoryStorage() }));
