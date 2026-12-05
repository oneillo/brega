// The reason a start gives when Rex opened the session's tab but the program
// in it never ran (index.ts). The pane is noted as soon as Rex opens it
// (M-26), so such a session has a place; the window finds these words on
// the trail's line that ended it, and still says the agent didn't start
// (src/renderer/start/state.ts). Pure, so the window can use it.
export const NEVER_RAN = "its session didn't start in Rex";
