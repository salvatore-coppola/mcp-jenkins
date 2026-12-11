import type { Tool } from "@modelcontextprotocol/sdk/types.js"
import type { ToolFilter } from "./common/index.js"

// The tools this process exposes, given MCP_JENKINS_ALLOW_TOOLS,
// MCP_JENKINS_BLOCK_TOOLS and MCP_JENKINS_READ_ONLY. An allowlist wins over a
// blocklist; read-only mode then drops every tool not annotated readOnlyHint,
// whichever list named it. The same set answers tools/list and gates
// tools/call: a tool hidden from the list must not stay callable by name.
export const selectTools = (tools: Tool[], filter: ToolFilter): Tool[] => {
  const { allowlist, blocklist, readOnly } = filter
  const listed = allowlist
    ? tools.filter((t) => allowlist.includes(t.name))
    : blocklist.length
      ? tools.filter((t) => !blocklist.includes(t.name))
      : tools
  return readOnly
    ? listed.filter((t) => t.annotations?.readOnlyHint === true)
    : listed
}
