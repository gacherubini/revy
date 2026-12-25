// Where the MCP of a round calls the dashboard (ops/open-source/mcp.mjs). Only from this machine, with the token of the round.
export const OPEN_SOURCE_TOOL = /^\/api\/open-source\/round\/(\d{1,15})\/tool$/;
export const OPEN_SOURCE_TOOL_LIMIT = 256 * 1024;
