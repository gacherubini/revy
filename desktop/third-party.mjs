// What the app takes from other projects, with fixed version: resources.mjs downloads, sources.mjs joins source code.
export const MINGIT = {
  versao: "2.56.1.windows.2",
  url: "https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.2/MinGit-2.56.1.2-64-bit.zip",
  sha256: "e9a9cad9be796c049d2bf709aadb728d85615011675b8e0c67548bda66f30d28",
};
// embedded-postgres does not bring pg_dump, which makes the daily backup: comes from the official package of the same version.
export const POSTGRES = {
  url: "https://get.enterprisedb.com/postgresql/postgresql-16.16-3-windows-x64-binaries.zip",
  sha256: "aef2668e9caf7cb7106335b57b098cb400afe9796912a28f9404de0f5d075ac1",
  programas: ["pg_dump.exe", "pg_restore.exe"],
};

// Mac. The whole Postgres comes from the official package (the same @embedded-postgres/darwin-* is made of; that one does not bring
// pg_dump and loses library links in npm). Serves both architectures: resources.mjs separates the dmg's.
export const POSTGRES_MAC = {
  url: "https://get.enterprisedb.com/postgresql/postgresql-16.16-2-osx-binaries.zip",
  sha256: "62dc3fa615194baa4c9bbe270d7be36109be83a28282380d9f7b7927325cc829",
  programas: ["postgres", "initdb", "pg_ctl", "pg_dump", "pg_restore"],
  // plpython3, plperl and pltcl ask for EnterpriseDB's Python, Perl and Tcl in /Library.
  semModulos: ["plpython3.dylib", "plperl.dylib", "pltcl.dylib"],
};
// GitHub Desktop's git. A clean Mac has no git: /usr/bin/git only opens the Command Line Tools window.
const DUGITE = "https://github.com/desktop/dugite-native/releases/download/v2.56.1-1/dugite-native-v2.56.1-43cd244-macOS";
export const GIT_MAC = {
  versao: "2.56.1",
  arm64: { url: `${DUGITE}-arm64.tar.gz`, sha256: "50d3cc0c2370304a137f52083912607b458fd05b2e1fed323379a8d264b5582a" },
  x64: { url: `${DUGITE}-x64.tar.gz`, sha256: "4522e2bdcc52c8f205f5fe561d337a24fa0a16d190ac47eb85fcc09a5fdb9da4" },
};
// From libexec/git-core the git and its commands stay. Git Credential Manager (.NET, about 90 MB) and LFS leave: GitHub
// login is via gh, and Windows MinGit also lacks LFS.
export const ficaNoGitDoMac = (nome) => (/^git(-|$)/.test(nome) && !/^git-(credential-manager|lfs)/.test(nome)) || nome === "mergetools";
// This git cannot relocate (built without RUNTIME_PREFIX): bin/git is this script, which says where it is.
export const ROTEIRO_DO_GIT = `#!/bin/sh
raiz="\${0%/*}/.."
export GIT_EXEC_PATH="$raiz/libexec/git-core" GIT_TEMPLATE_DIR="$raiz/share/git-core/templates"
export GIT_CONFIG_SYSTEM="\${GIT_CONFIG_SYSTEM:-$raiz/etc/gitconfig}"
exec "$raiz/libexec/git-core/git" "$@"
`;
// Source code of what the dmg carries under GPL or LGPL: git (and dugite-native recipes) and Postgres libiconv.
export const FONTES_DO_MAC = [
  `https://github.com/git/git/archive/refs/tags/v${GIT_MAC.versao}.tar.gz`,
  "https://github.com/desktop/dugite-native/archive/refs/tags/v2.56.1-1.tar.gz",
  "https://ftp.gnu.org/gnu/libiconv/libiconv-1.19.tar.gz",
];

const MSYS = "https://repo.msys2.org/msys/sources/", MINGW = "https://repo.msys2.org/mingw/sources/mingw-w64-";
// MinGit packages with a license asking for source code (GPL, LGPL, MPL): name in etc/package-versions.txt -> where the source is.
const DO_MSYS = { bash: "bash", coreutils: "coreutils", diffutils: "diffutils", findutils: "findutils", gawk: "gawk", grep: "grep", sed: "sed", gmp: "gmp", mpfr: "mpfr", rebase: "rebase", libiconv: "libiconv", libintl: "gettext", libreadline: "readline", "gcc-libs": "gcc" };
const DO_MINGW = { "gettext-runtime": "gettext", libiconv: "libiconv", libidn2: "libidn2", libtasn1: "libtasn1", libunistring: "libunistring", libgcc: "gcc", "ca-certificates": "ca-certificates" };

// `pacotes`: the text of etc/package-versions.txt; `runtime`: output of MinGit's `uname -r` (3.6.12-<commit>.x86_64).
// Throws if a listed package vanished: the list changed with MinGit and must be reviewed.
export function enderecosDosFontes({ pacotes, runtime }) {
  const versoes = new Map(pacotes.split(/\r?\n/).filter(Boolean).map((l) => l.trim().split(/\s+/)));
  const de = (mapa, prefixo, base) => Object.entries(mapa).map(([pacote, fonte]) => {
    const versao = versoes.get(prefixo + pacote);
    if (!versao) throw new Error(`o MinGit não lista mais o pacote ${prefixo + pacote}: reveja desktop/third-party.mjs`);
    return `${base}${fonte}-${versao}.src.tar.zst`;
  });
  const commit = /-([0-9a-f]{7,40})\./.exec(runtime)?.[1], extra = /\.([0-9a-f]{7,40})-\d+$/.exec(versoes.get("mingw-w64-ucrt-x86_64-git-extra") ?? "")?.[1];
  if (!commit || !extra) throw new Error("não achei o commit do msys2-runtime ou do build-extra no MinGit");
  return [...new Set([
    `https://github.com/git-for-windows/git/archive/refs/tags/v${MINGIT.versao}.tar.gz`,
    `https://github.com/git-for-windows/msys2-runtime/archive/${commit}.tar.gz`,
    `https://github.com/git-for-windows/build-extra/archive/${extra}.tar.gz`,
    ...de(DO_MSYS, "", MSYS), ...de(DO_MINGW, "mingw-w64-ucrt-x86_64-", MINGW),
    // libintl-9.dll and libiconv-2.dll that come with Postgres (LGPL).
    "https://ftp.gnu.org/gnu/gettext/gettext-0.19.8.tar.gz", "https://ftp.gnu.org/gnu/libiconv/libiconv-1.15.tar.gz",
  ])];
}
