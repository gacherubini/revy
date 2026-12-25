// The Cloudflare Worker door (wrangler.jsonc). publico/ files go straight; rest falls here.
import { criarEntrar } from './entrar.mjs';

export default { fetch: (pedido, env) => criarEntrar({ cliente: env.CLIENTE })(pedido) };
