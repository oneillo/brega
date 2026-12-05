// Security review, Batch 5, the attacker "window": the window and the store.
//
// Every attack that needs the real app, hidden: the page and the bridge
// (security-window-page.ts), then Review (security-window-review.ts). They are
// run from this one file so that they open one hidden app at a time. The full
// check runs up to nine test files at once, and with two files of these each
// keeping an app open, an older test of the keys in Review
// (window-agents-review.test.ts) lost its race and failed every time.
import "./security-window-page.ts";
import "./security-window-review.ts";
