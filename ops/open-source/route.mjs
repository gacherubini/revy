// Where the MCP of a round, or of a talk with the owner, calls the dashboard (ops/open-source/mcp.mjs). Only from this machine, with
// the token of that round or talk.
export const OPEN_SOURCE_TOOL = /^\/api\/open-source\/(round|talk)\/(\d{1,15})\/tool$/;
export const OPEN_SOURCE_TOOL_LIMIT = 256 * 1024;
