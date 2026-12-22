#!/usr/bin/env node
// PreToolUse hook for the built-in browser tools (mcp__Claude_Browser__*) when spec-creator calls them: it may
// only LOOK at the locally running app. Wired in hooks/hooks.json as:  node browser-readonly.mjs
//   navigate → only http(s)://localhost | 127.0.0.1 | [::1] (any port), or "back" / "forward"
//   computer → only actions that change nothing: screenshot, zoom, scroll, scroll_to, hover, wait
//   any other browser tool reaching this hook → deny (read-only tools such as read_page are not matched here)
// Clicks, typing and keys are denied: on a live local stack a click can start a paid job or delete data.
// Other agents and the main session are not this hook's business: allowed.
// Run the table: node --test 'plugins/sdd-engineering/tests/*.test.mjs'
import process from 'node:process';
import { deny, readStdinJson, isMain, ownAgent } from './lib/shell.mjs';

export const READ_ONLY_ACTIONS = ['screenshot', 'zoom', 'scroll', 'scroll_to', 'hover', 'wait'];
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/** Returns a reason when the browser call is not read-only on a local host, otherwise null. */
export function checkBrowserCall(toolName, toolInput) {
  const tool = String(toolName ?? '').replace(/^mcp__(?:remote-devices__)?Claude_Browser__/, '');
  const input = toolInput ?? {};
  if (tool === 'navigate') {
    const raw = String(input.url ?? '').trim();
    if (raw === 'back' || raw === 'forward') return null;
    let url;
    try {
      url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `http://${raw}`);
    } catch {
      return `'${raw}' is not a URL`;
    }
    if (!['http:', 'https:'].includes(url.protocol)) return `${url.protocol} URLs are not allowed`;
    if (!LOCAL_HOSTS.includes(url.hostname)) return `${url.hostname} is not a local host`;
    return null;
  }
  if (tool === 'computer') {
    const action = String(input.action ?? '');
    if (READ_ONLY_ACTIONS.includes(action)) return null;
    return `the '${action}' action can change the page or its data`;
  }
  return `${tool || 'this tool'} is not allowed`;
}

/** Decides one hook call; returns the deny message or null. Exported for the tests. */
export function decide(input) {
  if (!ownAgent(input?.agent_type, ['spec-creator'])) return null;
  const reason = checkBrowserCall(input.tool_name, input.tool_input);
  return reason
    ? `spec-creator may only look at the local app (localhost, no clicks or typing): ${reason}. Ask the user for a screenshot of that state instead.`
    : null;
}

if (isMain(import.meta.url)) {
  let input;
  try {
    input = await readStdinJson();
  } catch {
    deny('sdd-engineering browser-readonly: the hook could not parse the tool call.');
  }
  const msg = decide(input);
  if (msg) deny(msg);
  process.exit(0);
}
