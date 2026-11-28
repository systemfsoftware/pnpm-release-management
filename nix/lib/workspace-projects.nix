{ lib, src }:
let
  lines = lib.splitString "\n" (builtins.readFile (src + "/pnpm-workspace.yaml"));

  blockEntries = key: entry:
    (builtins.foldl'
      (acc: line:
        if builtins.match "${key}:[[:space:]]*" line != null then acc // { on = true; }
        else if acc.on && builtins.match "[^[:space:]-].*" line != null then acc // { on = false; }
        else if acc.on && entry line != null then acc // { found = acc.found ++ [ (builtins.head (entry line)) ]; }
        else acc)
      { on = false; found = [ ]; }
      lines).found;

  globs = blockEntries "packages" (line:
    builtins.match ''[[:space:]]*-[[:space:]]+["']?([^"'#]+[^"'#[:space:]])["']?[[:space:]]*(#.*)?'' line);

  dirsOf = glob:
    if lib.hasPrefix "!" glob then [ ]
    else if lib.hasSuffix "/*" glob then
      let parent = lib.removeSuffix "/*" glob;
      in if !builtins.pathExists (src + "/${parent}") then [ ]
      else lib.mapAttrsToList (name: _: "${parent}/${name}")
        (lib.filterAttrs (name: type: type == "directory" && builtins.pathExists (src + "/${parent}/${name}/package.json"))
          (builtins.readDir (src + "/${parent}")))
    else if lib.hasInfix "*" glob then
      throw "mkPnpmWorkspacePackages: workspace glob '${glob}' is not supported; use 'dir/*' or a literal path"
    else if builtins.pathExists (src + "/${glob}/package.json") then [ glob ]
    else [ ];

  excluded = map (lib.removePrefix "!") (lib.filter (lib.hasPrefix "!") globs);
in
{
  projects = lib.filter (dir: !(builtins.elem dir excluded)) (lib.unique (lib.concatMap dirsOf globs));

  patchFiles = blockEntries "patchedDependencies" (line:
    let m = builtins.match ''[[:space:]]+.*:[[:space:]]+["']?([^"'#[:space:]]+[.]patch)["']?[[:space:]]*(#.*)?'' line;
    in if m == null then null else [ (lib.removePrefix "./" (builtins.head m)) ]);
}
