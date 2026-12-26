import { rodarParte } from '../../ops/tests/parts.mjs';

await rodarParte(3, 4, new URL('./agent-conversation-cases.mjs', import.meta.url));
