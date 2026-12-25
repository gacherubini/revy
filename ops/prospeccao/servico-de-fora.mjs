// A service from outside the engine that servico.mjs also installs. In this version, none.
export const UNIT_DE_FORA = null;
export const temUnitDeFora = () => false;
export const unitDeFora = () => { throw new Error("nenhum serviço de fora nesta versão"); };
