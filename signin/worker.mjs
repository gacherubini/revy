// The Cloudflare Worker door (wrangler.jsonc). public/ files go straight; rest falls here.
import { criarEntrar } from './signin.mjs';

export default { fetch: (pedido, env) => criarEntrar({ cliente: env.CLIENTE })(pedido) };
