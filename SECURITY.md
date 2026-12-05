# Security

## Reporting a problem

Please report a security problem privately, not in a public issue.

Report it through the repository's private vulnerability reporting on GitHub:

1. Go to [Brega's repository](https://github.com/oneillo/brega) on GitHub.
2. Click the Security and quality tab under the repository's name. If you don't see it, click the menu with three dots there, then Security and quality.
3. Click Report a vulnerability, fill in the form, and click Submit report.

These are GitHub's steps, from [Privately reporting a security vulnerability](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability).

Say what you found, the steps that show it, and what it could let someone do. Only the latest code is looked after.

## What matters most here

Brega lets AI agents work on your tasks, so the rules it keeps against them matter most. For example:

- an agent that approves a task, deletes one for good, changes a line on a task's trail, or changes where a task came from;
- a session that passes for you or for another session;
- a session nobody watches that reaches the tasks file, the `tasks` command, your keys and passwords, or the web;
- a link in a task that opens without your click, or opens something other than a web page or a document;
- anything that makes Brega listen on the network.

The README's "Safety rules" says what Brega promises, and the limits it knows of. Among them: what a hand-off writes in its working folder can run when you next use git, build or test there, so look at what it changed first, new folders included. And your own Claude Code settings still count for sessions nobody watches: Brega can add to them, not take anything out.
