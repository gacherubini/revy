import { rodarParte } from '../../ops/tests/parts.mjs';

await rodarParte(4, 4, new URL('./agent-conversation-cases.mjs', import.meta.url));
