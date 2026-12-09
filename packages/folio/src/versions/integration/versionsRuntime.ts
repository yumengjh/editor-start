/**
 * What the versions host loads at run time: the controller (automatic
 * versions, safe points, restore) and its database. A separate chunk, so an
 * editor with `versions: false` never downloads it.
 */
export { createVersionController } from "./controller";
export { openVersionDatabase } from "./kv";
